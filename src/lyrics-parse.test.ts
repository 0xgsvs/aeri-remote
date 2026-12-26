// Rich lyric parser tests: TTML word timing + extras, QRC syllables, enhanced LRC.
import { assert, test } from 'orca/testing'
import {
  decodeXml,
  parseEnhancedLrc,
  parseQrc,
  parseStreamProviders,
  parseTtml
} from './lyrics-parse'

test('parses TTML line and word timings with language and extras', () => {
  const ttml = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="en">
<head><metadata><iTunesMetadata>
<translations><translation xml:lang="es"><text for="L1">Hola mundo</text></translation></translations>
<transliterations><transliteration xml:lang="en-Latn"><text for="L1">Hello world</text></transliteration></transliterations>
</iTunesMetadata></metadata></head>
<body><div><p begin="9.731" end="12.105" itunes:key="L1" ttm:agent="v1"><span begin="9.731" end="9.927">The</span> <span begin="9.927" end="10.284">club</span></p></div></body></tt>`
  const parsed = parseTtml(ttml, 20)
  assert.equal(parsed.wordSynced, true)
  assert.equal(parsed.language, 'en')
  assert.equal(parsed.lines.length, 1)
  const line = parsed.lines[0]
  assert.equal(line.time, 9.731)
  assert.equal(line.text, 'The club')
  assert.deepEqual(line.words, [
    { start: 9.731, end: 9.927, text: 'The ' },
    { start: 9.927, end: 10.284, text: 'club' }
  ])
  assert.equal(line.romanization, 'Hello world')
  assert.equal(line.translation, 'Hola mundo')
})

test('parses TTML line-synced paragraphs without word timings', () => {
  const ttml = `<tt xml:lang="ja"><body><p begin="00:01.50" end="00:03.25">こんにちは</p></body></tt>`
  const parsed = parseTtml(ttml, 10)
  assert.equal(parsed.wordSynced, false)
  assert.equal(parsed.lines.length, 1)
  assert.equal(parsed.lines[0].time, 1.5)
  assert.equal(parsed.lines[0].text, 'こんにちは')
  assert.equal(parsed.lines[0].words, undefined)
})

test('parses QRC syllable timing and skips title/credit rows', () => {
  const qrc = `<QrcInfos><LyricInfo><Lyric_1 LyricType="1" LyricContent="[ti:Song]
[ar:Artist]
[0,2380]Song(0,476) (476,95)by(571,190) (761,95)Artist(856,286)
[5000,2000]Hel(5000,500)lo(5500,500) (6000,100)world(6100,800)
" /></LyricInfo></QrcInfos>`
  const lines = parseQrc(qrc, 'Song', 'Artist', 20)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].time, 5)
  assert.equal(lines[0].text, 'Hello world')
  assert.deepEqual(lines[0].words?.slice(0, 2), [
    { start: 5, end: 5.5, text: 'Hel' },
    { start: 5.5, end: 6, text: 'lo' }
  ])
})

test('parses enhanced LRC word stamps', () => {
  const lines = parseEnhancedLrc('[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:03.00]Next line', 10)
  assert.equal(lines.length, 2)
  assert.equal(lines[0].time, 1)
  assert.equal(lines[0].text, 'Hello world')
  assert.equal(lines[0].words?.length, 2)
  assert.equal(lines[0].words?.[0].start, 1)
  assert.equal(lines[0].words?.[0].end, 1.5)
  assert.equal(lines[0].words?.[1].start, 1.5)
  assert.equal(lines[0].words?.[1].end, 3)
  assert.equal(lines[1].words, undefined)
})

test('repeated LRC line stamps keep their own times and word timings only once', () => {
  const lines = parseEnhancedLrc(
    '[00:10.00][01:02.00]<00:10.00>Hello <00:10.50>world\n[00:20.00]next',
    120
  )
  assert.deepEqual(
    lines.map((line) => line.time),
    [10, 20, 62]
  )
  assert.equal(lines[0].text, 'Hello world')
  assert.equal(lines[0].words?.length, 2)
  assert.equal(lines[0].words?.[1].end, 20)
  assert.equal(lines[0].end, 20)
  assert.equal(lines[1].text, 'next')
  assert.equal(lines[1].end, 62)
  assert.equal(lines[2].text, 'Hello world')
  assert.equal(lines[2].words, undefined)
  assert.equal(lines[2].end, 120)
})

test('skips QRC credit rows with CJK labels', () => {
  const qrc = `<QrcInfos><LyricInfo><Lyric_1 LyricContent="[0,1000]作词 : 某人
[2000,1000]First(2000,500) (2500,500)line(2500,500)" /></LyricInfo></QrcInfos>`
  const lines = parseQrc(qrc, '', '', 10)
  assert.equal(lines.length, 1)
  assert.equal(lines[0].time, 2)
  assert.equal(lines[0].text, 'First line')
})

test('decodeXml ignores out-of-range entities and parseSeconds rejects malformed timings', () => {
  assert.equal(decodeXml('&#99999999;'), '&#99999999;')
  assert.equal(decodeXml('&#x110000;'), '&#x110000;')
  assert.equal(decodeXml('&#65;&amp;&#x1F600;'), 'A&\u{1f600}')
  for (const value of ['soon', '-1', '1:xx']) {
    const parsed = parseTtml(`<tt><body><p begin="${value}">x</p></body></tt>`)
    assert.equal(parsed.lines.length, 0, value)
  }
  assert.equal(parseTtml('<tt><body><p begin="00:01.50">x</p></body></tt>').lines[0].time, 1.5)
  assert.equal(parseTtml('<tt><body><p begin="1.5s">x</p></body></tt>').lines[0].time, 1.5)
  assert.equal(parseTtml('<tt><body><p begin="500ms">x</p></body></tt>').lines[0].time, 0.5)
})

test('parses SSE provider events', () => {
  const providers = parseStreamProviders(
    [
      'event: metadata',
      'data: {"song":"S"}',
      '',
      'event: provider',
      'data: {"provider":"lrclib","results":{"synced":"[00:01.00]Hi"}}',
      '',
      'event: provider',
      'data: {"provider":"qq","results":{"lyrics":"qrc"}}',
      '',
      'event: provider',
      'data: {"provider":"lrclib","results":{"plain":"Hi"}}',
      '',
      'event: done',
      'data: {}'
    ].join('\n')
  )
  assert.equal(providers.length, 2)
  assert.equal(providers[0].provider, 'lrclib')
  assert.equal(providers[0].results.plain, 'Hi')
  assert.equal(providers[1].provider, 'qq')
})
