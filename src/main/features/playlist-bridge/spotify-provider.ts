import type { SpotifyErrorCode, SpotifyPlaylist } from '/@/shared/playlist-bridge/spotify-types';

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const spotifyRedirectUri = 'http://127.0.0.1:43821/spotify/callback';
const tokenEndpoint = 'https://accounts.spotify.com/api/token';

export class SpotifyError extends Error {
    readonly code: SpotifyErrorCode;
    readonly retryAfter?: number;

    constructor(code: SpotifyErrorCode, retryAfter?: number) {
        super(code);
        this.code = code;
        this.retryAfter = retryAfter;
    }
}

export const createSpotifyAuthorization = (clientId: string) => {
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    const url = new URL('https://accounts.spotify.com/authorize');
    url.search = new URLSearchParams({
        client_id: clientId,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        redirect_uri: spotifyRedirectUri,
        response_type: 'code',
        scope: 'playlist-read-private playlist-read-collaborative',
        state,
    }).toString();
    return { state, url: url.href, verifier };
};

export const readSpotifyCallback = (target: string, expectedState: string) => {
    const callback = new URL(spotifyRedirectUri);
    if (target.split('?')[0] !== callback.pathname) {
        return null;
    }
    const params = new URL(callback.origin + target).searchParams;
    const actual = Buffer.from(params.get('state') ?? '');
    const expected = Buffer.from(expectedState);
    if (
        params.getAll('state').length !== 1 ||
        actual.length !== expected.length ||
        !timingSafeEqual(actual, expected)
    ) {
        return null;
    }
    if (params.has('error')) {
        throw new SpotifyError('accessDenied');
    }
    const code = params.get('code');
    if (!code || params.getAll('code').length !== 1) {
        throw new SpotifyError('invalidResponse');
    }
    return code;
};

const tokenSchema = z.object({
    access_token: z.string().min(1),
    expires_in: z.number().positive(),
    refresh_token: z.string().min(1).optional(),
    token_type: z.string().regex(/^Bearer$/i),
});

type SpotifyTokens = z.infer<typeof tokenSchema>;

const fetchSpotify = async (request: typeof fetch, url: string, init: RequestInit) => {
    const deadline = AbortSignal.timeout(20_000);
    try {
        return await request(url, {
            ...init,
            redirect: 'error',
            signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
        });
    } catch {
        throw new SpotifyError(
            init.signal?.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'connection',
        );
    }
};

const readJson = async <T>(response: Response, schema: z.ZodType<T>): Promise<T> => {
    try {
        return schema.parse(await response.json());
    } catch {
        throw new SpotifyError('invalidResponse');
    }
};

const throwSpotifyHttpError = (response: Response): never => {
    switch (response.status) {
        case 401:
            throw new SpotifyError('notSignedIn');
        case 403:
            throw new SpotifyError('accessDenied');
        case 404:
            throw new SpotifyError('notFound');
        case 429: {
            const retryAfter = Number(response.headers.get('retry-after'));
            throw new SpotifyError('rateLimited', retryAfter > 0 ? retryAfter : undefined);
        }
        default:
            throw new SpotifyError('connection');
    }
};

export class SpotifySession {
    get connected() {
        return (
            !!this.refreshToken || !!(this.accessToken && Date.now() < this.accessToken.expiresAt)
        );
    }
    private accessToken: null | { expiresAt: number; value: string } = null;

    private readonly clientId: string;
    private refreshToken: null | string;
    private readonly request: typeof fetch;
    private readonly saveRefreshToken: (token: null | string) => void;

    constructor(
        clientId: string,
        saveRefreshToken: (token: null | string) => void,
        refreshToken: null | string,
        request: typeof fetch = fetch,
    ) {
        this.clientId = clientId;
        this.refreshToken = refreshToken;
        this.request = request;
        this.saveRefreshToken = saveRefreshToken;
    }

    async authorize(code: string, verifier: string, signal: AbortSignal) {
        const tokens = await this.exchange(
            {
                code,
                code_verifier: verifier,
                grant_type: 'authorization_code',
                redirect_uri: spotifyRedirectUri,
            },
            signal,
        );
        if (signal.aborted) {
            throw new SpotifyError('cancelled');
        }
        this.updateTokens(tokens, tokens.refresh_token ?? null);
    }

    disconnect() {
        this.accessToken = null;
        this.refreshToken = null;
        this.saveRefreshToken(null);
    }

    async get(url: string, signal: AbortSignal) {
        const path = new URL(url);
        if (path.origin !== 'https://api.spotify.com' || path.username || path.password) {
            throw new SpotifyError('invalidResponse');
        }
        const getWithToken = (token: string) =>
            fetchSpotify(this.request, url, {
                headers: { Authorization: `Bearer ${token}` },
                signal,
            });

        const token = this.accessToken;
        const access =
            token && Date.now() < token.expiresAt - 30_000
                ? token.value
                : await this.refresh(signal);
        let response = await getWithToken(access);
        if (response.status === 401) {
            response = await getWithToken(await this.refresh(signal));
        }
        if (response.status === 401) {
            this.disconnect();
        }
        if (!response.ok) {
            return throwSpotifyHttpError(response);
        }
        return response;
    }

    private async exchange(params: Record<string, string>, signal: AbortSignal) {
        const response = await fetchSpotify(this.request, tokenEndpoint, {
            body: new URLSearchParams({ ...params, client_id: this.clientId }),
            method: 'POST',
            signal,
        });
        if (!response.ok) {
            if (response.status === 400) {
                const body: unknown = await response.json().catch(() => null);
                if (z.object({ error: z.literal('invalid_grant') }).safeParse(body).success) {
                    if (params.grant_type === 'refresh_token') {
                        this.disconnect();
                    }
                    throw new SpotifyError('notSignedIn');
                }
                throw new SpotifyError('configuration');
            }
            return throwSpotifyHttpError(response);
        }
        return readJson(response, tokenSchema);
    }

    private async refresh(signal: AbortSignal) {
        if (!this.refreshToken) {
            throw new SpotifyError('notSignedIn');
        }
        const tokens = await this.exchange(
            { grant_type: 'refresh_token', refresh_token: this.refreshToken },
            signal,
        );
        if (signal.aborted) {
            throw new SpotifyError('cancelled');
        }
        this.updateTokens(tokens, tokens.refresh_token ?? this.refreshToken);
        return tokens.access_token;
    }

    private updateTokens(tokens: SpotifyTokens, refreshToken: null | string) {
        this.accessToken = {
            expiresAt: Date.now() + tokens.expires_in * 1000,
            value: tokens.access_token,
        };
        this.refreshToken = refreshToken;
        this.saveRefreshToken(refreshToken);
    }
}

const headerSchema = z.object({
    images: z.array(z.object({ url: z.string() })).nullish(),
    name: z.string(),
    owner: z.object({ display_name: z.string().nullish(), id: z.string().optional() }).nullish(),
});
const pageSchema = z.object({ items: z.array(z.unknown()), next: z.string().nullable() });
const entrySchema = z.object({ item: z.unknown().optional(), track: z.unknown().optional() });
const trackSchema = z.object({
    album: z.object({ name: z.string().nullish() }).nullish(),
    artists: z.array(z.object({ name: z.string().nullish() })).nullish(),
    duration_ms: z.number().nonnegative().nullish(),
    name: z.string().min(1),
    type: z.literal('track'),
});

const getCover = (source?: string) => {
    if (!source) {
        return null;
    }
    try {
        const url = new URL(source);
        return [
            'https://i.scdn.co',
            'https://image-cdn-ak.spotifycdn.com',
            'https://mosaic.scdn.co',
        ].includes(url.origin) &&
            !url.username &&
            !url.password
            ? url.href
            : null;
    } catch {
        return null;
    }
};

export const readSpotifyPlaylist = async (
    id: string,
    get: (url: string) => Promise<Response>,
): Promise<SpotifyPlaylist> => {
    if (!/^[a-zA-Z0-9]{22}$/.test(id)) {
        throw new SpotifyError('invalidLink');
    }
    const path = `/v1/playlists/${id}`;
    const origin = 'https://api.spotify.com';
    const header = await readJson(await get(origin + path), headerSchema);
    const account = header.owner?.id
        ? await readJson(await get(origin + '/v1/me'), z.object({ id: z.string() }))
        : null;
    const items: SpotifyPlaylist['items'] = [];
    const seen = new Set<string>();
    let next: null | string = `${origin}${path}/items?limit=50&additional_types=track%2Cepisode`;
    while (next) {
        let pageUrl: URL;
        try {
            pageUrl = new URL(next);
        } catch {
            throw new SpotifyError('invalidResponse');
        }
        if (
            pageUrl.origin !== origin ||
            pageUrl.pathname !== path + '/items' ||
            pageUrl.username ||
            pageUrl.password ||
            seen.has(pageUrl.href)
        ) {
            throw new SpotifyError('invalidResponse');
        }
        seen.add(pageUrl.href);
        const page = await readJson(await get(pageUrl.href), pageSchema);
        for (const raw of page.items) {
            const entry = entrySchema.safeParse(raw);
            const track = trackSchema.safeParse(
                entry.data?.item === undefined ? entry.data?.track : entry.data.item,
            );
            items.push(
                track.success
                    ? {
                          album: track.data.album?.name ?? null,
                          artists: (track.data.artists ?? []).flatMap(({ name }) =>
                              name ? [name] : [],
                          ),
                          durationMs: track.data.duration_ms ?? null,
                          title: track.data.name,
                      }
                    : null,
            );
        }
        next = page.next;
    }
    return {
        cover: getCover(header.images?.[0]?.url),
        items,
        name: header.name,
        ownedByCurrentUser: !!account && account.id === header.owner?.id,
        owner: header.owner?.display_name || header.owner?.id || null,
        url: `https://open.spotify.com/playlist/${id}`,
    };
};
