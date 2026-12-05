const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const source = path.join(root, 'apps/web/src/services/rideWithGps.ts')
const { loadTs } = require('./rwgps-ts-loader.cjs')
const {
  parseRwgpsRouteId: parse,
  isRwgpsRouteId: valid,
  rwgpsCoordinate: coord,
  convertRwgpsRoute: convert,
} = loadTs(source)
for (const [input, expected] of [
  ['123', 123],
  [' 123 ', 123],
  ['https://ridewithgps.com/routes/123', 123],
  ['https://www.ridewithgps.com/routes/123/', 123],
  ['https://ridewithgps.com/routes/123?foo=bar#map', 123],
  ['9007199254740991', Number.MAX_SAFE_INTEGER],
])
  test(`valid route input ${input}`, () => assert.equal(parse(input), expected))
for (const input of [
  '',
  '0',
  '-1',
  '1.2',
  '1e3',
  '9007199254740992',
  'http://ridewithgps.com/routes/1',
  'https://ridewithgps.com.evil.test/routes/1',
  'https://evil.test/ridewithgps.com/routes/1',
  'https://evil.test@ridewithgps.com/routes/1',
  'https://ridewithgps.com:444/routes/1',
  'javascript:alert(1)',
  'https://ridewithgps.com/trips/1',
  'https://ridewithgps.com/routes/1/edit',
])
  test(`reject route input ${input}`, () => assert.throws(() => parse(input)))
test('list route IDs must be positive safe numbers', () => {
  for (const x of [null, true, '1', 0, -1, 1.5, Infinity, NaN, 9007199254740992])
    assert.equal(valid(x), false)
  assert.equal(valid(1), true)
})
for (const x of [null, undefined, '', '  ', false, [], {}, '0x10', 'Infinity', 'NaN', Infinity])
  test(`reject coordinate ${typeof x}:${String(x)}`, () => assert.ok(Number.isNaN(coord(x))))
test('accept zero, decimal strings, scientific notation', () => {
  assert.equal(coord(0), 0)
  assert.equal(coord(' -1.25 '), -1.25)
  assert.equal(coord('1e-3'), 0.001)
})
const base = () => ({
  name: 'Test',
  track_points: [
    { x: 0, y: 0, e: 0 },
    { x: 1, y: 1, e: -5 },
  ],
})
test('valid GPX includes zero and negative elevation', () => {
  const { gpx } = convert(base())
  assert.match(gpx, /<trkpt lat="0" lon="0"><ele>0<\/ele>/)
  assert.match(gpx, /<ele>-5<\/ele>/)
})
test('invalid elevation omitted', () => {
  for (const e of [null, undefined, '', false, 'bad', Infinity, []]) {
    const r = base()
    r.track_points.forEach((p) => (p.e = e))
    assert.doesNotMatch(convert(r).gpx, /<ele>/)
  }
})
test('invalid track points omitted', () => {
  const r = base()
  r.track_points.push(null, {}, { x: 181, y: 0 }, { x: 0, y: -91 }, { x: null, y: 0 })
  assert.equal((convert(r).gpx.match(/<trkpt /g) || []).length, 2)
})
test('coordinate boundary values accepted', () =>
  assert.match(
    convert({
      track_points: [
        { x: -180, y: -90 },
        { x: 180, y: 90 },
      ],
    }).gpx,
    /lat="90" lon="180"/,
  ))
test('missing, malformed and degenerate geometry rejected', () => {
  for (const r of [
    null,
    [],
    {},
    { track_points: [{ x: 1, y: 1 }] },
    {
      track_points: [
        { x: 1, y: 1 },
        { x: 1, y: 1 },
      ],
    },
    {
      track_points: [
        { x: null, y: 0 },
        { x: 1, y: 1 },
      ],
    },
  ])
    assert.throws(() => convert(r))
})
test('waypoint aliases, names and types preserved', () => {
  const r = base()
  r.points_of_interest = [
    { lng: 0, lat: 0, name: 'Water & Fuel', type_name: 'Aid Station' },
    { longitude: 1, latitude: 1, title: 'Cafe', type: 'food' },
    { x: 2, y: 2, name: 'Original', type: 7 },
  ]
  const { gpx } = convert(r)
  assert.match(gpx, /<name>Water &amp; Fuel<\/name><type>Aid Station<\/type>/)
  assert.match(gpx, /<name>Cafe<\/name><type>food<\/type>/)
  assert.match(gpx, /<name>Original<\/name><type>7<\/type>/)
})
test('invalid and endpoint waypoints omitted', () => {
  const r = base()
  r.points_of_interest = [
    null,
    { x: 181, y: 0 },
    { x: 0, y: null },
    ...['start', 'finish', 'segment_start', 'segment_end'].map((type) => ({ x: 0, y: 0, type })),
  ]
  assert.doesNotMatch(convert(r).gpx, /<wpt /)
})
test('XML injection escaped and invalid controls removed', () => {
  const r = base()
  r.name = '</name><evil>&"\u0000'
  r.points_of_interest = [{ x: 0, y: 0, name: '<script>', type: 'a&b' }]
  const { gpx } = convert(r)
  assert.doesNotMatch(gpx, /<evil>|<script>|\u0000/)
  assert.match(gpx, /&lt;evil&gt;/)
  assert.match(gpx, /a&amp;b/)
})
test('filename sanitization and fallback', () => {
  assert.equal(convert({ ...base(), name: 'a/b\\c:d' }).filename, 'a-b-c-d.gpx')
  assert.equal(convert({ ...base(), name: null }).filename, 'ride-with-gps-route.gpx')
})
test('conversion does not mutate input', () => {
  const r = base()
  const snapshot = JSON.stringify(r)
  convert(r)
  assert.equal(JSON.stringify(r), snapshot)
})
