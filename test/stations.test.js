import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { slim, dedupe, kmBetween, qualityBars, streamLabel, langOf, createCatalog, GENRES } from '../lib/stations.js';

// meta.js is a plain browser script that sets window.*: run it with a stand-in window.
const rules = {};
vm.runInNewContext(readFileSync(new URL('../meta.js', import.meta.url), 'utf8'), { window: rules });
const catalog = createCatalog(rules);

const station = (fields) => slim({ stationuuid: fields.name, url: 'https://example.com/live', countrycode: 'KR', ...fields });

test('slim keeps what the app uses', () => {
  const s = slim({ stationuuid: 'u1', name: ' KBS ', url: 'http://a', url_resolved: 'https://b ', tags: 'pop, ,news', codec: 'UNKNOWN', countrycode: 'KR', geo_lat: 37.5 });
  assert.equal(s.id, 'u1');
  assert.equal(s.name, 'KBS');
  assert.equal(s.url, 'https://b');
  assert.deepEqual(s.tags, ['pop', 'news']);
  assert.equal(s.codec, '');
  assert.equal(s.lat, 37.5);
  assert.equal(s.lon, null);
});

test('dedupe keeps the first copy of a stream or a name', () => {
  const list = [
    { name: 'A', url: 'u1' }, { name: 'a', url: 'u2' }, { name: 'B', url: 'u1' }, { name: 'C', url: '' }, { name: 'D', url: 'u3' },
  ];
  assert.deepEqual(dedupe(list).map((s) => s.name), ['A', 'D']);
});

test('small helpers', () => {
  assert.ok(Math.abs(kmBetween(35.690, 139.692, 34.694, 135.502) - 397) < 10); // Tokyo–Osaka
  assert.equal(qualityBars({ bitrate: 0 }), 0);
  assert.equal(qualityBars({ bitrate: 128 }), 4);
  assert.equal(streamLabel({ hls: true, codec: '' }), 'HLS');
  assert.equal(streamLabel({ codec: 'MP3', bitrate: 128 }), 'MP3 · 128');
  assert.equal(langOf({ cc: 'JP' }), 'ja');
  assert.equal(langOf({ cc: 'KR' }), 'ko');
  assert.equal(langOf({ cc: 'US' }), '');
});

test('meta.js fills city and tags for big networks', () => {
  const cool = catalog.info(station({ name: 'KBS Cool FM' }));
  assert.equal(cool.city, 'Seoul');
  assert.ok(cool.tags.includes('K-pop'));
  const busan = catalog.info(station({ name: '부산 MBC FM4U' }));
  assert.equal(busan.city, 'Busan'); // a city in the name beats the network's home
});

test('meta.js city order: online, then name, then region, then coordinates', () => {
  assert.equal(catalog.info(station({ name: 'Plaza One', url: 'https://plaza.one/mp3' })).city, 'Online');
  assert.equal(catalog.info(station({ name: 'Some FM', state: 'seoul-si' })).city, 'Seoul');
  assert.equal(catalog.info(station({ name: 'Some FM', state: 'south korea' })).city, '');
  assert.equal(catalog.info(station({ name: 'Some FM', state: 'gimhae' })).city, 'Gimhae');
  assert.equal(catalog.info(station({ name: 'Some FM', geo_lat: 35.18, geo_long: 129.08 })).city, 'Busan');
  assert.equal(catalog.info(station({ name: 'Some FM', geo_lat: 35.908, geo_long: 127.767 })).city, ''); // placeholder
});

test('quiet tags are searchable but not shown', () => {
  const s = station({ name: 'X', tags: 'korea,ballad' });
  assert.deepEqual(catalog.info(s).shown, ['ballad']);
  assert.ok(catalog.searchText(s).includes('korea'));
});

test('search finds stations by native-script aliases', () => {
  const kbs = station({ name: 'KBS 1Radio', homepage: 'https://www.kbs.co.kr/' });
  assert.ok(catalog.searchText(kbs).includes('케이비에스'));
  assert.ok(catalog.searchText(kbs).includes('kbscokr'));
});

test('genres match tags and names', () => {
  const jazz = GENRES.find((g) => g.id === 'jazz');
  assert.ok(catalog.matchesGenre(station({ name: 'KBS Classic FM' }), jazz));
  assert.ok(!catalog.matchesGenre(station({ name: 'YTN News' }), jazz));
});
