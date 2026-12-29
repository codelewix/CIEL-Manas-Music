import type { ImportTrackMetadata } from '/@/shared/playlist-bridge/library-matcher';

import { api } from '/@/renderer/api';
import { matchPlaylistTracks } from '/@/shared/playlist-bridge/library-matcher';

export const compareSpotifyPlaylist = (
    items: readonly (ImportTrackMetadata | null)[],
    serverId: string,
    signal: AbortSignal,
    onProgress: (completed: number) => void,
) =>
    matchPlaylistTracks(
        items,
        async (query, searchSignal) => {
            const { songs } = await api.controller.search({
                apiClientProps: { serverId, signal: searchSignal },
                query: { albumArtistLimit: 0, albumLimit: 0, query, songLimit: 50 },
            });
            return songs
                .filter((song) => !song.missing)
                .map((song) => ({
                    album: song.album,
                    artists: song.artists.length
                        ? song.artists.map((artist) => artist.name)
                        : [song.artistName],
                    durationMs: song.duration,
                    songId: song.id,
                    title: song.name,
                }));
        },
        signal,
        onProgress,
    );
