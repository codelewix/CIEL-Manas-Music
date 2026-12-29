import type { ImportTrackMetadata } from './library-matcher';

export type SpotifyErrorCode =
    | 'accessDenied'
    | 'busy'
    | 'callbackUnavailable'
    | 'cancelled'
    | 'configuration'
    | 'connection'
    | 'invalidLink'
    | 'invalidResponse'
    | 'notFound'
    | 'notSignedIn'
    | 'rateLimited'
    | 'timeout';

export interface SpotifyPlaylist {
    cover: null | string;
    items: (ImportTrackMetadata | null)[];
    name: string;
    ownedByCurrentUser: boolean;
    owner: null | string;
    url: string;
}

export type SpotifyResult<T> = { error: SpotifyErrorCode; retryAfter?: number } | { value: T };

export type SpotifyStatus = 'connected' | 'disconnected' | 'unconfigured';
