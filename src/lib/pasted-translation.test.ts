import { describe, expect, it } from 'vitest'
import { alignPastedLines, looksLikeRomaji, pastedTranslationTrack, readPastedText, PASTED_SOURCE, type PastedTranslation } from './pasted-translation'
import { glossStems, lexicalReader, loadLexicon } from './ja-en-lexicon'
import { stemOf, stemsOf } from './english-stems.mjs'
import type { LyricTrack } from '../types'

// Sentences written for this test, not lyrics.
const ROWS = ['今日は天気がいい', '明日は雨が降るらしい', '駅まで歩いて行く', '友達と映画を見た', '夜は星がきれいだった', '朝ごはんにパンを食べた', '古い手紙を箱にしまった', '海の音が遠くで聞こえる']
const ENGLISH = ['The weather is nice today', 'They say it will rain tomorrow', 'I walk to the station', 'I watched a movie with a friend', 'The stars were beautiful at night', 'I ate bread for breakfast', 'I put the old letters away in a box', 'I can hear the sound of the sea far away']
const original = (texts = ROWS): LyricTrack => ({ id: 'o', language: 'ja', label: '日本語', kind: 'original', source: 's', lines: texts.map((text, index) => ({ startMs: index * 4000, text })) })

describe('reading a pasted translation', () => {
  it('drops section labels and page furniture and keeps the verses apart', () => {
    const read = readPastedText('12 Contributors\n[Verse 1]\nline one\nline two\n\n(Chorus)\nline three\nYou might also like\nline four\n\n\nBridge:\nline five\n3Embed', 'en')
    expect(read.timed).toBe(false)
    expect(read.stanzas).toEqual([['line one', 'line two'], ['line three', 'line four'], ['line five']])
  })

  it('leaves out lines in the script of the original when a page shows both', () => {
    expect(readPastedText('今日は天気がいい\nThe weather is nice today\n明日は雨\nRain tomorrow', 'en').stanzas).toEqual([['The weather is nice today', 'Rain tomorrow']])
    // A Chinese translation is in Han characters itself: only kana marks the Japanese.
    expect(readPastedText('今日は天気がいい\n今天天气很好', 'zh-Hans').stanzas).toEqual([['今天天气很好']])
  })

  it('recognises a timed lyric file', () => {
    const read = readPastedText('[00:01.00]one\n[00:05.50]two\n[00:09.00]three', 'en')
    expect(read.timed).toBe(true)
    expect(read.stanzas).toEqual([['one', 'two', 'three']])
  })
})

describe('putting a pasted translation on the rows', () => {
  it('goes on line for line when there is one line per row and nothing to check the meaning with', () => {
    expect(alignPastedLines(['a', 'b', 'c'], [['x', 'y'], ['z']])).toEqual({ texts: ['x', 'y', 'z'], lineForLine: true })
  })

  it('finds a line that was split in two and one that stands for two rows', async () => {
    const reader = lexicalReader(await loadLexicon())
    // "I walk / to the station" is one row; rows 4 and 5 are one line in the translation.
    const pasted = [[ENGLISH[0], ENGLISH[1], 'I walk', 'to the station'], [`${ENGLISH[3]}, ${ENGLISH[4].toLowerCase()}`, ENGLISH[5], ENGLISH[6], ENGLISH[7]]]
    const result = alignPastedLines(ROWS, pasted, reader)
    expect(result.lineForLine).toBe(false)
    expect(result.texts[0]).toBe(ENGLISH[0])
    expect(result.texts[2]).toBe('I walk to the station')
    expect(result.texts[3]).toBe(`${ENGLISH[3]}, ${ENGLISH[4].toLowerCase()}`)
    expect(result.texts[4]).toBe('')
    expect(result.texts.slice(5)).toEqual(ENGLISH.slice(5))
  })

  it('sees through a merge and a split that leave the count unchanged', async () => {
    const reader = lexicalReader(await loadLexicon())
    // Eight lines for eight rows, but rows 2 and 3 share a line and row 7 has two.
    const pasted = [[ENGLISH[0], `${ENGLISH[1]} and ${ENGLISH[2]}`, ENGLISH[3], ENGLISH[4], ENGLISH[5], ENGLISH[6], 'I can hear the sound of the sea', 'far away']]
    const result = alignPastedLines(ROWS, pasted, reader)
    expect(result.lineForLine).toBe(false)
    expect(result.texts[3]).toBe(ENGLISH[3])
    expect(result.texts[6]).toBe(ENGLISH[6])
    expect(result.texts[7]).toBe('I can hear the sound of the sea far away')
  })

  it('keeps a true line-for-line translation line for line when it checks the meaning', async () => {
    const result = alignPastedLines(ROWS, [ENGLISH], lexicalReader(await loadLexicon()))
    expect(result).toEqual({ texts: ENGLISH, lineForLine: true })
  })

  it('loses no line: one that no row takes joins its neighbour', () => {
    const result = alignPastedLines(['短い', 'とても長い長い長い長い行です', '短い'], [['a', 'a very very very long long line', 'b', 'c d']], undefined)
    expect(result.texts.join(' ').split(' ').sort()).toEqual('a a very very very long long line b c d'.split(' ').sort())
  })
})

// A Chinese rendering of ROWS, written for these tests.
const CHINESE = ['今天天气很好', '听说明天会下雨', '我走路去车站', '和朋友看了电影', '夜里的星星很美', '早饭吃了面包', '把旧信收进了箱子', '远处传来海的声音']

describe('a page around the translation', () => {
  it('leaves out the heading, links and credits a page prints with the text', () => {
    const page = ['Evening Walk', 'Some Band', 'Some Band - Evening Walk (English Translation)', '', ...ENGLISH.slice(0, 4), '', ...ENGLISH.slice(4), '', 'Translated by a kind stranger', 'Source: https://example.com/evening-walk', 'https://example.com/evening-walk', 'English translation:'].join('\n')
    const read = readPastedText(page, 'en', { rows: ROWS, original: 'ja', title: 'Evening Walk', artist: 'Some Band' })
    expect(read.stanzas).toEqual([ENGLISH.slice(0, 4), ENGLISH.slice(4)])
  })

  it('keeps a first line that is the name of the song when the song opens with it', () => {
    const rows = ['Evening Walk', ...ROWS]
    const read = readPastedText(['Evening Walk', ...ENGLISH].join('\n'), 'en', { rows, original: 'ja', title: 'Evening Walk', artist: 'Some Band' })
    expect(read.stanzas[0][0]).toBe('Evening Walk')
    // Further down it is a line like any other, whatever the song opens with.
    expect(readPastedText([...ENGLISH, 'Evening Walk'].join('\n'), 'en', { rows: ROWS, title: 'Evening Walk' }).stanzas[0]).toHaveLength(9)
  })

  it('keeps lines that only begin like a credit', () => {
    const lines = ['Source of all my trouble, you', 'Translation is a kind of love', 'Original sin and all that', 'Lyrics I never wrote']
    expect(readPastedText(lines.join('\n'), 'en').stanzas).toEqual([lines])
  })

  it('leaves out the original when a page prints it with a Chinese translation', () => {
    const english = ['Walking home in the rain', 'Nobody waits for me', 'The lights are going out', 'I count the steps again', 'Somewhere a door is closing']
    const chinese = ['在雨中走回家', '没有人在等我', '灯一盏盏熄灭', '我又数了一遍台阶', '某处有扇门正在关上']
    const interleaved = english.flatMap((line, index) => [line, chinese[index]]).join('\n')
    expect(readPastedText(interleaved, 'zh-Hans', { rows: english, original: 'en' }).stanzas).toEqual([chinese])
    // One block after the other is the same page.
    expect(readPastedText([...english, '', ...chinese].join('\n'), 'zh-Hans', { rows: english, original: 'en' }).stanzas).toEqual([chinese])
    // A few lines without a Chinese character belong to a Chinese translation.
    expect(readPastedText(['Oh yeah', ...chinese].join('\n'), 'zh-Hans', { rows: english, original: 'en' }).stanzas).toEqual([['Oh yeah', ...chinese]])
  })

  it('leaves out romaji printed with an English translation of a Japanese song', () => {
    const romaji = ['kyou wa tenki ga ii', 'ashita wa ame ga furu rashii', 'eki made aruite iku', 'tomodachi to eiga wo mita', 'yoru wa hoshi ga kirei datta', 'asagohan ni pan wo tabeta', 'furui tegami wo hako ni shimatta', 'umi no oto ga tooku de kikoeru']
    for (const line of romaji) expect(looksLikeRomaji(line)).toBe(true)
    for (const line of ENGLISH) expect(looksLikeRomaji(line)).toBe(false)
    const interleaved = romaji.flatMap((line, index) => [line, ENGLISH[index]]).join('\n')
    expect(readPastedText(interleaved, 'en', { rows: ROWS, original: 'ja' }).stanzas).toEqual([ENGLISH])
    // Kanji, romaji and English, each in its block.
    expect(readPastedText([...ROWS, '', ...romaji, '', ...ENGLISH].join('\n'), 'en', { rows: ROWS, original: 'ja' }).stanzas).toEqual([ENGLISH])
    // English that happens to read as romaji stays when the page has no romaji.
    const plain = ['I see you again', ...ENGLISH]
    expect(looksLikeRomaji(plain[0])).toBe(true)
    expect(readPastedText(plain.join('\n'), 'en', { rows: ROWS, original: 'ja' }).stanzas).toEqual([plain])
  })

  it('leaves out lines in Hangul, and the rows of a song in Latin letters printed with their translation', () => {
    expect(readPastedText('오늘은 날씨가 좋다\nThe weather is nice today\n내일은 비\nRain tomorrow\nThe end', 'en').stanzas).toEqual([['The weather is nice today', 'Rain tomorrow', 'The end']])
    const spanish = ['Camino a casa bajo la lluvia', 'Nadie me espera', 'Las luces se apagan', 'Cuento los pasos otra vez', 'En alguna parte se cierra una puerta']
    const english = ['Walking home in the rain', 'Nobody waits for me', 'The lights are going out', 'I count the steps again', 'Somewhere a door is closing']
    expect(readPastedText(spanish.flatMap((line, index) => [line, english[index]]).join('\n'), 'en', { rows: spanish, original: 'es' }).stanzas).toEqual([english])
    // A song mostly in English already: its English lines are their own translation.
    const mixed = ['Stay with me tonight', 'Under the city lights', '今日は天気がいい', 'Never let me go', 'Hold on to the night', 'One more time']
    const kept = ['Stay with me tonight', 'Under the city lights', 'The weather is nice today', 'Never let me go', 'Hold on to the night', 'One more time']
    expect(readPastedText(kept.join('\n'), 'en', { rows: mixed, original: 'ja' }).stanzas).toEqual([kept])
  })
})

describe('a paste that holds less than the song', () => {
  // Two verses, a chorus sung three times, a bridge: rows 0-1 are the chorus.
  const song = [ROWS[2], ROWS[3], ROWS[0], ROWS[1], ROWS[4], ROWS[5], ROWS[0], ROWS[1], ROWS[6], ROWS[7], ROWS[0], ROWS[1]]
  const said = (lines: string[]) => [lines[2], lines[3], lines[0], lines[1], lines[4], lines[5], lines[0], lines[1], lines[6], lines[7], lines[0], lines[1]]

  it('gives a chorus the page wrote once to every time it is sung', async () => {
    const reader = lexicalReader(await loadLexicon())
    const once = [[ENGLISH[2], ENGLISH[3]], [ENGLISH[0], ENGLISH[1]], [ENGLISH[4], ENGLISH[5]], [ENGLISH[6], ENGLISH[7]]]
    expect(alignPastedLines(song, once, reader).texts).toEqual(said(ENGLISH))
    // The same without a dictionary (a Chinese translation).
    const onceChinese = [[CHINESE[2], CHINESE[3]], [CHINESE[0], CHINESE[1]], [CHINESE[4], CHINESE[5]], [CHINESE[6], CHINESE[7]]]
    expect(alignPastedLines(song, onceChinese).texts).toEqual(said(CHINESE))
  })

  it('gives a chorus left out at the end the lines it had before', async () => {
    const reader = lexicalReader(await loadLexicon())
    const pasted = [said(ENGLISH).slice(0, 10)]
    expect(alignPastedLines(song, pasted, reader).texts).toEqual(said(ENGLISH))
  })

  it('leaves the rows after a translation that stops early empty', async () => {
    const reader = lexicalReader(await loadLexicon())
    const rows = [...ROWS, ...ROWS.map(row => `${row}ね`).reverse()]
    const result = alignPastedLines(rows, [ENGLISH.slice(0, 4), ENGLISH.slice(4)], reader)
    expect(result.texts.slice(0, 8)).toEqual(ENGLISH)
    expect(result.texts.slice(8)).toEqual(ROWS.map(() => ''))
    expect(result.lineForLine).toBe(false)
  })

  it('still reads a whole translation as the whole song', async () => {
    const reader = lexicalReader(await loadLexicon())
    // Every chorus written out: line for line.
    expect(alignPastedLines(song, [said(ENGLISH)], reader)).toEqual({ texts: said(ENGLISH), lineForLine: true })
    // A chorus worded differently each time is still one line per row.
    const varied = said(ENGLISH).map((line, index) => index >= 6 && (index === 6 || index === 7 || index >= 10) ? `${line} (again)` : line)
    expect(alignPastedLines(song, [varied], reader).texts).toEqual(varied)
    // Two rows to a line throughout: the lines are spread over the song, none left at the end.
    const halved = [[`${ENGLISH[0]} ${ENGLISH[1]}`, `${ENGLISH[2]} ${ENGLISH[3]}`], [`${ENGLISH[4]} ${ENGLISH[5]}`, `${ENGLISH[6]} ${ENGLISH[7]}`]]
    expect(alignPastedLines(ROWS, halved, reader).texts).toEqual([halved[0][0], '', halved[0][1], '', halved[1][0], '', halved[1][1], ''])
  })

  it('counts the rows that carry a translation, and refuses a whole page', async () => {
    const reader = lexicalReader(await loadLexicon())
    const rows = [...ROWS, ...ROWS.map(row => `${row}ね`).reverse()]
    const result = pastedTranslationTrack(original(rows), ENGLISH.join('\n'), 'en', reader)
    expect(result).toMatchObject({ lines: 8, rows: 16, filled: 8, placed: 'aligned' })
    const page = Array.from({ length: 120 }, (_, index) => `Some other text of the page, line ${index}`).join('\n')
    expect(pastedTranslationTrack(original(), page, 'en', reader)).toEqual({ refused: 'too-much' })
  })
})

describe('the track a paste becomes', () => {
  it('is a translation on the times of the original, credits left alone', async () => {
    const song = original(['作词 : someone', ...ROWS])
    const result = pastedTranslationTrack(song, ENGLISH.join('\n'), 'en', lexicalReader(await loadLexicon())) as PastedTranslation
    expect(result).toMatchObject({ lines: 8, rows: 8, filled: 8, placed: 'line-for-line' })
    expect(result.track).toMatchObject({ id: 'pasted-en', language: 'en', label: 'English', kind: 'translation', source: PASTED_SOURCE })
    expect(result.track.lines.map(line => line.startMs)).toEqual(song.lines.map(line => line.startMs))
    expect(result.track.lines[0].text).toBe('')
    expect(result.track.lines[1].text).toBe(ENGLISH[0])
  })

  it('takes a timed lyric file by its own times', () => {
    const result = pastedTranslationTrack(original(), '[00:00.00]one\n[00:04.00]two\n[00:08.00]three\n[00:12.00]four', 'en') as PastedTranslation
    expect(result.placed).toBe('timed')
    expect(result.track.lines.map(line => [line.startMs, line.text])).toEqual([[0, 'one'], [4000, 'two'], [8000, 'three'], [12_000, 'four']])
  })

  it('refuses what is too little to be the song', () => {
    expect(pastedTranslationTrack(original(), 'just a title', 'en')).toEqual({ refused: 'too-little' })
    expect(pastedTranslationTrack(original(), 'one\ntwo', 'en')).toEqual({ refused: 'too-little' })
    expect(pastedTranslationTrack(original(), '今日は天気がいい\n明日は雨が降るらしい\n駅まで歩いて行く', 'en')).toEqual({ refused: 'too-little' })
  })
})

describe('the dictionary side', () => {
  it('gives the English stems a Japanese line is glossed with, inflected words included', async () => {
    const lexicon = await loadLexicon()
    const stems = glossStems('駅まで歩いて行く', lexicon)
    expect(stems.has(stemOf('station'))).toBe(true)
    expect(stems.has(stemOf('walk'))).toBe(true)
    expect(glossStems('ねえ、ねえ', lexicon).size).toBe(0)
    // A Latin word named like something every object has is not a word of the list.
    expect(glossStems('constructor toString valueOf', lexicon).size).toBe(0)
  })

  it('cuts both sides the same way', () => {
    expect(stemOf('running')).toBe(stemOf('run'))
    expect(stemOf('stars')).toBe(stemOf('star'))
    expect(stemOf('hoped')).toBe(stemOf('hope'))
    expect([...stemsOf("I'm walking to the stations")]).toEqual([stemOf('walk'), stemOf('station')])
  })
})
