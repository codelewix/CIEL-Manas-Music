/* eslint-disable @typescript-eslint/explicit-function-return-type -- Native Node JavaScript tests. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import {
    createSpotifyAuthorization,
    readSpotifyCallback,
    readSpotifyPlaylist,
    spotifyRedirectUri,
    SpotifySession,
} from './spotify-provider.ts';

const id = '3cEYpjA9oz9GiPac4AsH4n';
const playlistEndpoint = `https://api.spotify.com/v1/playlists/${id}`;
const authResponse = (extra = {}) =>
    Response.json({
        access_token: 'access',
        expires_in: 3600,
        token_type: 'Bearer',
        ...extra,
    });
const signal = () => new AbortController().signal;

test('PKCE generates independent random state and valid S256 challenge', () => {
    const flow = createSpotifyAuthorization('client');
    const url = new URL(flow.url);
    assert.notEqual(flow.state, createSpotifyAuthorization('client').state);
    assert.match(flow.verifier, /^[A-Za-z0-9_-]{43,128}$/);
    assert.equal(url.origin, 'https://accounts.spotify.com');
    assert.equal(url.searchParams.get('state'), flow.state);
    assert.equal(url.searchParams.get('redirect_uri'), spotifyRedirectUri);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(
        url.searchParams.get('code_challenge'),
        createHash('sha256').update(flow.verifier).digest('base64url'),
    );
    assert.equal(url.searchParams.has('client_secret'), false);
    assert.ok(
        url.searchParams
            .get('scope')
            .split(' ')
            .every((scope) => scope.startsWith('playlist-read-')),
    );
});

test('callback needs the exact path and one valid state and code', () => {
    const callback = '/spotify/callback';
    assert.equal(readSpotifyCallback(callback + '?state=expected&code=one', 'expected'), 'one');
    assert.equal(readSpotifyCallback(callback + '?state=wrong&code=one', 'expected'), null);
    assert.equal(
        readSpotifyCallback(callback + '?state=expected&state=expected&code=one', 'expected'),
        null,
    );
    assert.equal(readSpotifyCallback('/wrong?state=expected&code=one', 'expected'), null);
    assert.throws(
        () => readSpotifyCallback(callback + '?state=expected&code=one&code=two', 'expected'),
        { code: 'invalidResponse' },
    );
    assert.throws(
        () => readSpotifyCallback(callback + '?state=expected&error=access_denied', 'expected'),
        { code: 'accessDenied' },
    );
});

test('exchanges the authorization code, refreshes expiring tokens and retains unrotated refresh token', async () => {
    const saved = [];
    const calls = [];
    const spotify = new SpotifySession(
        'client',
        (token) => saved.push(token),
        null,
        async (url, init) => {
            calls.push({ init, url });
            if (calls.length === 1) {
                return authResponse({ expires_in: 1, refresh_token: 'refresh' });
            }
            if (calls.length === 2) {
                return authResponse({ access_token: 'new' });
            }
            return Response.json({});
        },
    );
    await spotify.authorize('code', 'verifier', signal());
    await spotify.get(playlistEndpoint, signal());
    assert.equal(calls[0].init.body.get('code_verifier'), 'verifier');
    assert.equal(calls[0].init.body.has('client_secret'), false);
    assert.equal(calls[1].init.body.get('refresh_token'), 'refresh');
    assert.equal(calls[2].init.headers.Authorization, 'Bearer new');
    assert.equal(calls[2].init.redirect, 'error');
    assert.deepEqual(saved, ['refresh', 'refresh']);
});

test('refreshes once after a 401 and stores a rotated refresh token', async () => {
    const saved = [];
    const responses = [
        authResponse({ access_token: 'old' }),
        new Response(null, { status: 401 }),
        authResponse({ access_token: 'new', refresh_token: 'rotated' }),
        Response.json({ name: 'playlist' }),
    ];
    const spotify = new SpotifySession(
        'client',
        (token) => saved.push(token),
        'original',
        async () => responses.shift(),
    );
    assert.deepEqual(await (await spotify.get(playlistEndpoint, signal())).json(), {
        name: 'playlist',
    });
    assert.deepEqual(saved, ['original', 'rotated']);
    assert.equal(responses.length, 0);
});

test('clears revoked credentials and surfaces permission and rate errors', async () => {
    const removed = [];
    const revoked = new SpotifySession(
        'client',
        (token) => removed.push(token),
        'revoked',
        async () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
    );
    await assert.rejects(revoked.get(playlistEndpoint, signal()), { code: 'notSignedIn' });
    assert.equal(revoked.connected, false);
    assert.deepEqual(removed, [null]);

    for (const [status, code] of [
        [403, 'accessDenied'],
        [404, 'notFound'],
        [429, 'rateLimited'],
    ]) {
        const spotify = new SpotifySession(
            'client',
            () => {},
            'refresh',
            async (url) =>
                url.startsWith('https://accounts.spotify.com')
                    ? authResponse()
                    : new Response(null, { headers: { 'Retry-After': '12' }, status }),
        );
        await assert.rejects(
            spotify.get(playlistEndpoint, signal()),
            (error) => error.code === code && (status !== 429 || error.retryAfter === 12),
        );
    }
});

test('paginates in order, preserves duplicates and retains unavailable positions', async () => {
    const urls = [];
    const song = {
        album: { name: 'Album' },
        artists: [{ name: 'Artist' }],
        duration_ms: 180000,
        name: 'Song',
        type: 'track',
    };
    const pages = [
        {
            images: [{ url: 'https://i.scdn.co/image/example' }],
            name: 'Owned',
            owner: { display_name: 'Owner', id: 'same-user' },
        },
        {
            items: [{ item: song }, { item: null }, { item: { name: 'Episode', type: 'episode' } }],
            next: playlistEndpoint + '/items?offset=3',
        },
        {
            items: [{ item: { ...song, is_local: true, name: 'Local' } }, { item: song }],
            next: null,
        },
    ];
    const playlist = await readSpotifyPlaylist(id, async (url) => {
        urls.push(url);
        return Response.json(url.endsWith('/v1/me') ? { id: 'same-user' } : pages.shift());
    });
    assert.equal(playlist.cover, 'https://i.scdn.co/image/example');
    assert.equal(playlist.owner, 'Owner');
    assert.deepEqual(
        playlist.items.map((item) => item?.title ?? null),
        ['Song', null, null, 'Local', 'Song'],
    );
    assert.equal(playlist.ownedByCurrentUser, true);
    assert.equal(urls.length, 4);
});

test('rejects unexpected pagination destinations and repeated pages', async () => {
    for (const next of [
        'https://example.test/items',
        playlistEndpoint + '/elsewhere',
        playlistEndpoint + '/items?limit=50&additional_types=track%2Cepisode',
    ]) {
        let count = 0;
        await assert.rejects(
            readSpotifyPlaylist(id, async () =>
                Response.json(++count === 1 ? { name: 'Owned' } : { items: [], next }),
            ),
            { code: 'invalidResponse' },
        );
        assert.equal(count, 2);
    }
});

test('returns an empty playlist and omits artwork from other origins', async () => {
    const playlist = await readSpotifyPlaylist(id, async (url) =>
        Response.json(
            url === playlistEndpoint
                ? {
                      images: [{ url: 'https://other.test/image.png' }],
                      name: 'Empty',
                      owner: { id: 'owner-id' },
                  }
                : url.endsWith('/v1/me')
                  ? { id: 'another-user' }
                  : { items: [], next: null },
        ),
    );
    assert.deepEqual(playlist.items, []);
    assert.equal(playlist.cover, null);
    assert.equal(playlist.owner, 'owner-id');
    assert.equal(playlist.ownedByCurrentUser, false);
});
