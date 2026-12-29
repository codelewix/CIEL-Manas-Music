import type { SpotifyResult, SpotifyStatus } from '/@/shared/playlist-bridge/spotify-types';
import type { BrowserWindow, IpcMainInvokeEvent } from 'electron';

import { ipcMain, safeStorage, shell } from 'electron';
import Store from 'electron-store';
import { createServer } from 'node:http';

import {
    createSpotifyAuthorization,
    readSpotifyCallback,
    readSpotifyPlaylist,
    SpotifyError,
    spotifyRedirectUri,
    SpotifySession,
} from './spotify-provider';

import log from '/@/main/logger';
import { parseSpotifyPlaylistId } from '/@/shared/playlist-bridge/spotify-playlist-url';

const redirect = new URL(spotifyRedirectUri);

const openSpotifyLogin = (url: string, state: string, signal: AbortSignal) =>
    new Promise<string>((resolve, reject) => {
        if (signal.aborted) {
            reject(new SpotifyError('cancelled'));
            return;
        }
        const server = createServer((request, response) => {
            if (request.method !== 'GET' || request.headers.host !== redirect.host) {
                response.writeHead(404).end();
                return;
            }
            try {
                const code = readSpotifyCallback(request.url ?? '', state);
                if (!code) {
                    response.writeHead(400).end('Invalid callback');
                    return;
                }
                response
                    .writeHead(200, { 'Cache-Control': 'no-store' })
                    .end('Spotify authorization received. Return to CIEL Manas Music.');
                finish(() => resolve(code));
            } catch (error) {
                response
                    .writeHead(400, { 'Cache-Control': 'no-store' })
                    .end('Spotify authorization did not complete. Return to CIEL Manas Music.');
                finish(() => reject(error));
            }
        });
        let settled = false;
        const finish = (settle: () => void) => {
            if (settled) {
                return;
            }
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            server.close();
            settle();
        };
        const cancel = () => finish(() => reject(new SpotifyError('cancelled')));
        const timer = setTimeout(() => finish(() => reject(new SpotifyError('timeout'))), 180_000);

        signal.addEventListener('abort', cancel, { once: true });
        server.requestTimeout = 10_000;
        server.once('error', () => finish(() => reject(new SpotifyError('callbackUnavailable'))));
        server.listen(Number(redirect.port), redirect.hostname, () => {
            if (!signal.aborted) {
                void shell
                    .openExternal(url)
                    .catch(() => finish(() => reject(new SpotifyError('connection'))));
            }
        });
    });

const normalizePage = (url: string) => {
    const page = new URL(url);
    page.hash = '';
    page.search = '';
    return page.href;
};

const canPersist = () => {
    if (!safeStorage.isEncryptionAvailable()) {
        return false;
    }
    if (process.platform !== 'linux') {
        return true;
    }
    const backend = safeStorage.getSelectedStorageBackend();
    return backend !== 'basic_text' && backend !== 'unknown';
};

export const registerPlaylistBridge = (
    getWindow: () => BrowserWindow | null,
    rendererUrl: string,
) => {
    const configuredId = process.env.CIEL_SPOTIFY_CLIENT_ID?.trim();
    const clientId = /^[a-f0-9]{32}$/i.test(configuredId ?? '') ? configuredId : undefined;
    let session: SpotifySession | undefined;
    let operation: AbortController | undefined;
    const getSession = () => {
        if (!clientId) {
            throw new SpotifyError('configuration');
        }
        if (session) {
            return session;
        }
        let refreshToken: null | string = null;
        let credentials: Store<{ refreshToken?: string }> | undefined;
        try {
            credentials = new Store<{ refreshToken?: string }>({
                name: `playlist-bridge-spotify-${clientId}`,
            });
            const encrypted = credentials.get('refreshToken');
            if (encrypted && canPersist()) {
                refreshToken = safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
            }
        } catch {
            log.warn('Could not read protected Spotify session');
        }
        session = new SpotifySession(
            clientId,
            (token) => {
                try {
                    if (!token) {
                        credentials?.delete('refreshToken');
                    } else if (canPersist()) {
                        credentials?.set(
                            'refreshToken',
                            safeStorage.encryptString(token).toString('base64'),
                        );
                    }
                } catch {
                    log.warn('Could not update protected Spotify session');
                }
            },
            refreshToken,
        );
        return session;
    };

    const allowed = (event: IpcMainInvokeEvent) => {
        const window = getWindow();
        const frame = event.senderFrame;
        return (
            window?.webContents === event.sender &&
            !!frame &&
            frame === event.sender.mainFrame &&
            !!frame.url &&
            normalizePage(frame.url) === normalizePage(rendererUrl)
        );
    };

    const run = async <T>(
        event: IpcMainInvokeEvent,
        handler: (signal: AbortSignal) => Promise<T>,
    ): Promise<SpotifyResult<T>> => {
        if (!allowed(event)) {
            return { error: 'accessDenied' };
        }
        if (operation) {
            return { error: 'busy' };
        }
        const controller = new AbortController();
        const cancel = () => controller.abort();
        operation = controller;
        event.sender.once('destroyed', cancel);
        try {
            const value = await handler(controller.signal);
            return controller.signal.aborted ? { error: 'cancelled' } : { value };
        } catch (error) {
            if (error instanceof SpotifyError) {
                return { error: error.code, retryAfter: error.retryAfter };
            }
            log.warn('Unexpected Spotify import failure');
            return { error: controller.signal.aborted ? 'cancelled' : 'connection' };
        } finally {
            event.sender.removeListener('destroyed', cancel);
            operation = undefined;
        }
    };

    ipcMain.handle('playlist-bridge:status', (event): SpotifyResult<SpotifyStatus> => {
        if (!allowed(event)) {
            return { error: 'accessDenied' };
        }
        return {
            value: !clientId
                ? 'unconfigured'
                : getSession().connected
                  ? 'connected'
                  : 'disconnected',
        };
    });
    ipcMain.handle('playlist-bridge:connect', (event) =>
        run(event, async (signal) => {
            const spotify = getSession();
            const { state, url, verifier } = createSpotifyAuthorization(clientId!);
            const code = await openSpotifyLogin(url, state, signal);
            await spotify.authorize(code, verifier, signal);
            return 'connected' as const;
        }),
    );
    ipcMain.handle('playlist-bridge:disconnect', (event) =>
        run(event, async () => {
            getSession().disconnect();
            return 'disconnected' as const;
        }),
    );
    ipcMain.handle('playlist-bridge:cancel', (event) => {
        if (allowed(event)) {
            operation?.abort();
        }
    });
    ipcMain.handle('playlist-bridge:read', (event, input: unknown) =>
        run(event, (signal) => {
            const id =
                typeof input === 'string' && input.length <= 2048
                    ? parseSpotifyPlaylistId(input)
                    : null;
            if (!id) {
                throw new SpotifyError('invalidLink');
            }
            const spotify = getSession();
            return readSpotifyPlaylist(id, (url) => spotify.get(url, signal));
        }),
    );
};
