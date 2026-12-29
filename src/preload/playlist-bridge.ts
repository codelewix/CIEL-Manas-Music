import type {
    SpotifyPlaylist,
    SpotifyResult,
    SpotifyStatus,
} from '/@/shared/playlist-bridge/spotify-types';

import { ipcRenderer } from 'electron';

export const playlistBridge = {
    cancel: (): Promise<void> => ipcRenderer.invoke('playlist-bridge:cancel'),
    connect: (): Promise<SpotifyResult<SpotifyStatus>> =>
        ipcRenderer.invoke('playlist-bridge:connect'),
    disconnect: (): Promise<SpotifyResult<SpotifyStatus>> =>
        ipcRenderer.invoke('playlist-bridge:disconnect'),
    read: (url: string): Promise<SpotifyResult<SpotifyPlaylist>> =>
        ipcRenderer.invoke('playlist-bridge:read', url),
    status: (): Promise<SpotifyResult<SpotifyStatus>> =>
        ipcRenderer.invoke('playlist-bridge:status'),
};
