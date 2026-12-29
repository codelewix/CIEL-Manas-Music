import type {
    SpotifyErrorCode,
    SpotifyPlaylist,
    SpotifyStatus,
} from '/@/shared/playlist-bridge/spotify-types';
import type { FormEvent } from 'react';

import isElectron from 'is-electron';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { compareSpotifyPlaylist } from './compare-spotify-playlist';
import styles from './playlist-bridge-modal.module.css';

import { useCurrentServer } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Modal } from '/@/shared/components/modal/modal';
import { Stack } from '/@/shared/components/stack/stack';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';
import { parseSpotifyPlaylistId } from '/@/shared/playlist-bridge/spotify-playlist-url';
import { ServerType } from '/@/shared/types/domain-types';

const pageSize = 30;

export const PlaylistBridgeButton = () => {
    const { t } = useTranslation();
    const server = useCurrentServer();
    const [opened, handlers] = useDisclosure(false);
    if (!isElectron() || !window.api?.playlistBridge || server?.type !== ServerType.NAVIDROME) {
        return null;
    }
    return (
        <>
            <Button onClick={handlers.open} variant="default">
                {t('page.playlistBridge.title')}
            </Button>
            <Modal
                handlers={handlers}
                opened={opened}
                size="xl"
                title={t('page.playlistBridge.title')}
            >
                {opened && (
                    <PlaylistBridgeForm
                        close={handlers.close}
                        key={server.id}
                        serverId={server.id}
                    />
                )}
            </Modal>
        </>
    );
};

const PlaylistBridgeForm = ({ close, serverId }: { close: () => void; serverId: string }) => {
    const { t } = useTranslation();
    const api = window.api.playlistBridge;
    const [connection, setConnection] = useState<SpotifyStatus>();
    const [url, setUrl] = useState('');
    const [playlist, setPlaylist] = useState<SpotifyPlaylist>();
    const [error, setError] = useState<'library' | SpotifyErrorCode>();
    const [retryAfter, setRetryAfter] = useState<number>();
    const [operation, setOperation] = useState<'compare' | 'connect' | 'disconnect' | 'read'>();
    const [progress, setProgress] = useState(0);
    const [offset, setOffset] = useState(0);
    const [matches, setMatches] = useState<Awaited<ReturnType<typeof compareSpotifyPlaylist>>>();
    const [choices, setChoices] = useState<Record<number, string>>({});
    const current = useRef<null | { controller: AbortController; spotify: boolean }>(null);

    useEffect(() => {
        const lifecycle = new AbortController();
        void api
            .status()
            .then((result) => {
                if (!lifecycle.signal.aborted) {
                    if ('error' in result) {
                        setError(result.error);
                    } else {
                        setConnection(result.value);
                    }
                }
            })
            .catch(() => {
                if (!lifecycle.signal.aborted) {
                    setError('connection');
                }
            });
        return () => {
            lifecycle.abort();
            const active = current.current;
            current.current = null;
            active?.controller.abort();
            if (active?.spotify) {
                void api.cancel().catch(() => {});
            }
        };
    }, [api]);

    const perform = async (
        kind: NonNullable<typeof operation>,
        action: (signal: AbortSignal) => Promise<void>,
    ) => {
        if (current.current) {
            return;
        }
        const controller = new AbortController();
        current.current = { controller, spotify: kind !== 'compare' };
        setOperation(kind);
        setError(undefined);
        setRetryAfter(undefined);
        try {
            await action(controller.signal);
        } catch {
            if (!controller.signal.aborted) {
                setError(kind === 'compare' ? 'library' : 'connection');
            }
        } finally {
            if (current.current?.controller === controller) {
                current.current = null;
                controller.abort();
                setOperation(undefined);
            }
        }
    };

    const changeConnection = (kind: 'connect' | 'disconnect') =>
        perform(kind, async (signal) => {
            const result = await api[kind]();
            if (!signal.aborted) {
                if ('error' in result) {
                    setError(result.error);
                    setRetryAfter(result.retryAfter);
                } else {
                    setConnection(result.value);
                    if (kind === 'disconnect') {
                        setPlaylist(undefined);
                        setMatches(undefined);
                        setChoices({});
                    }
                }
            }
        });

    const read = (event: FormEvent) => {
        event.preventDefault();
        if (!parseSpotifyPlaylistId(url)) {
            setError('invalidLink');
            return;
        }
        void perform('read', async (signal) => {
            setPlaylist(undefined);
            setMatches(undefined);
            setChoices({});
            const result = await api.read(url);
            if (signal.aborted) {
                return;
            }
            if ('error' in result) {
                setError(result.error);
                setRetryAfter(result.retryAfter);
                if (result.error === 'notSignedIn') {
                    setConnection('disconnected');
                }
            } else {
                setOffset(0);
                setPlaylist(result.value);
            }
        });
    };

    const compare = () => {
        if (!playlist?.ownedByCurrentUser) {
            return;
        }
        void perform('compare', async (signal) => {
            setProgress(0);
            const rows = await compareSpotifyPlaylist(
                playlist.items,
                serverId,
                signal,
                setProgress,
            );
            if (!signal.aborted) {
                setOffset(0);
                setMatches(rows);
                setChoices({});
            }
        });
    };

    return (
        <Stack gap="md">
            <Group justify="space-between">
                <span aria-live="polite">
                    {connection
                        ? t(`page.playlistBridge.status.${connection}`)
                        : !error && t('page.playlistBridge.status.checking')}
                </span>
                {connection === 'disconnected' && (
                    <Button
                        disabled={!!operation}
                        loading={operation === 'connect'}
                        onClick={() => void changeConnection('connect')}
                    >
                        {t('page.playlistBridge.connect')}
                    </Button>
                )}
                {connection === 'connected' && (
                    <Button
                        disabled={!!operation}
                        onClick={() => void changeConnection('disconnect')}
                        variant="subtle"
                    >
                        {t('page.playlistBridge.disconnect')}
                    </Button>
                )}
            </Group>
            <form onSubmit={read}>
                <Stack gap="sm">
                    <TextInput
                        autoComplete="off"
                        data-autofocus
                        disabled={!!operation}
                        error={
                            error === 'invalidLink'
                                ? t('page.playlistBridge.errors.invalidLink')
                                : undefined
                        }
                        label={t('page.playlistBridge.url')}
                        maxLength={2048}
                        onChange={(event) => {
                            setUrl(event.currentTarget.value);
                            if (error === 'invalidLink') {
                                setError(undefined);
                            }
                        }}
                        placeholder="https://open.spotify.com/playlist/…"
                        value={url}
                    />
                    <Group>
                        <Button
                            disabled={connection !== 'connected' || !!operation || !url.trim()}
                            loading={operation === 'read'}
                            type="submit"
                        >
                            {t('page.playlistBridge.preview')}
                        </Button>
                    </Group>
                </Stack>
            </form>
            {error && error !== 'invalidLink' && (
                <p className={styles.error} role="alert">
                    {t(`page.playlistBridge.errors.${error}`)}
                    {retryAfter
                        ? ` ${t('page.playlistBridge.retryAfter', { count: retryAfter })}`
                        : ''}
                </p>
            )}
            {operation === 'connect' && (
                <span role="status">{t('page.playlistBridge.browser')}</span>
            )}
            {operation === 'read' && <span role="status">{t('page.playlistBridge.reading')}</span>}
            {operation === 'compare' && (
                <span role="status">
                    {t('page.playlistBridge.progress', {
                        completed: progress,
                        total: playlist?.items.length,
                    })}
                </span>
            )}
            {playlist && (
                <Stack gap="sm">
                    <div className={styles.preview}>
                        {playlist.cover && (
                            <img
                                alt=""
                                className={styles.cover}
                                referrerPolicy="no-referrer"
                                src={playlist.cover}
                            />
                        )}
                        <div>
                            <h3>{playlist.name}</h3>
                            {playlist.owner && (
                                <div>
                                    {t('page.playlistBridge.owner', { name: playlist.owner })}
                                </div>
                            )}
                            <div>
                                {t('entity.trackWithCount', { count: playlist.items.length })}
                            </div>
                            <a
                                className={styles.source}
                                href={playlist.url}
                                rel="noreferrer"
                                target="_blank"
                            >
                                <Icon icon="brandSpotify" size="sm" />
                                {t('page.playlistBridge.spotifySource')}
                            </a>
                        </div>
                    </div>
                    {!playlist.items.length && (
                        <p role="status">{t('page.playlistBridge.empty')}</p>
                    )}
                    {!playlist.ownedByCurrentUser && <p>{t('page.playlistBridge.ownedOnly')}</p>}
                    {matches && <p role="status">{t('page.playlistBridge.review')}</p>}
                    <ol
                        aria-label={t('entity.trackWithCount', { count: playlist.items.length })}
                        className={styles.items}
                        key={offset}
                        start={offset + 1}
                        tabIndex={0}
                    >
                        {playlist.items.slice(offset, offset + pageSize).map((item, index) => {
                            const position = offset + index;
                            const match = matches?.[position];
                            return (
                                <li key={position}>
                                    <strong>
                                        {item?.title ?? t('page.playlistBridge.unavailable')}
                                    </strong>
                                    {item && (
                                        <div>
                                            {[item.artists.join(', '), item.album]
                                                .filter(Boolean)
                                                .join(' · ')}
                                        </div>
                                    )}
                                    {match && (
                                        <div className={styles.match}>
                                            <span>
                                                {t(`page.playlistBridge.match.${match.confidence}`)}
                                            </span>
                                            {!!match.candidates.length && (
                                                <select
                                                    aria-label={t('page.playlistBridge.choose', {
                                                        position: position + 1,
                                                    })}
                                                    onChange={(event) =>
                                                        setChoices({
                                                            ...choices,
                                                            [position]: event.currentTarget.value,
                                                        })
                                                    }
                                                    value={
                                                        choices[position] ??
                                                        (match.confidence === 'exact'
                                                            ? match.candidates[0].songId
                                                            : '')
                                                    }
                                                >
                                                    <option value="">
                                                        {t('page.playlistBridge.pending')}
                                                    </option>
                                                    {match.candidates.map(({ songId }) => {
                                                        const song = match.songs.find(
                                                            (candidate) =>
                                                                candidate.songId === songId,
                                                        )!;
                                                        const seconds = Math.round(
                                                            (song.durationMs ?? 0) / 1000,
                                                        );
                                                        const duration =
                                                            seconds > 0
                                                                ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
                                                                : '';
                                                        return (
                                                            <option key={songId} value={songId}>
                                                                {[
                                                                    song.title,
                                                                    song.artists.join(', '),
                                                                    song.album,
                                                                    duration,
                                                                ]
                                                                    .filter(Boolean)
                                                                    .join(' · ')}
                                                            </option>
                                                        );
                                                    })}
                                                </select>
                                            )}
                                        </div>
                                    )}
                                </li>
                            );
                        })}
                    </ol>
                    {playlist.items.length > pageSize && (
                        <Group>
                            <Button
                                disabled={offset === 0}
                                onClick={() => setOffset(offset - pageSize)}
                                variant="default"
                            >
                                {t('page.playlistBridge.previous')}
                            </Button>
                            <span aria-live="polite">
                                {offset + 1}–{Math.min(offset + pageSize, playlist.items.length)} /{' '}
                                {playlist.items.length}
                            </span>
                            <Button
                                disabled={offset + pageSize >= playlist.items.length}
                                onClick={() => setOffset(offset + pageSize)}
                                variant="default"
                            >
                                {t('page.playlistBridge.next')}
                            </Button>
                        </Group>
                    )}
                </Stack>
            )}
            <Group justify="flex-end">
                <Button onClick={close} variant="default">
                    {t('common.cancel')}
                </Button>
                <Button
                    disabled={
                        !!operation ||
                        !playlist?.ownedByCurrentUser ||
                        !playlist.items.some(Boolean) ||
                        !!matches
                    }
                    onClick={compare}
                >
                    {t('page.playlistBridge.continue')}
                </Button>
            </Group>
        </Stack>
    );
};
