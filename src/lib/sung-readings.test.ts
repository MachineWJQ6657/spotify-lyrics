import { describe, expect, it } from 'vitest'
import { READING_CLOSE, READING_MID, READING_OPEN, rubyOfMarked } from './reading-marks'
import { standingSungReadings, sungCandidatesOfLine, sungOfLine, sungReadingsOfLine, sungReadingsOfSong, sungText, withSungReadings } from './sung-readings'

const mark = (kanji: string, reading: string) => `${READING_OPEN}${kanji}${READING_MID}${reading}${READING_CLOSE}`
const verdicts = (marked: string, romaji: string) => sungCandidatesOfLine(marked, romaji).map(candidate => `${candidate.kanji}:${candidate.reading}=${candidate.verdict}`)

// Sentences written for these tests, not lyrics.
describe('readings taken from the romaji of a lyric source', () => {
  it('takes a native word where the analysis read the borrowed way', () => {
    // あの夜君が: the analysis read 君 as くん.
    const line = `あの${mark('夜', 'よる')}${mark('君', 'くん')}が`
    expect(sungReadingsOfLine(line, 'a no yo ru ki mi ga')).toEqual([[3, '君', 'きみ']])
    expect(sungReadingsOfLine(`${mark('今', 'こん')}${mark('空', 'そら')}の${mark('下', 'した')}`, 'i ma so ra no shi ta')).toEqual([[0, '今', 'いま']])
    expect(sungReadingsOfLine(`${mark('夏', 'なつ')}${mark('色', 'しょく')}に`, 'na tsu i ro ni')).toEqual([[1, '色', 'いろ']])
  })

  it('reads romaji written word by word as well as kana by kana', () => {
    const line = `いつか${mark('君', 'くん')}が${mark('笑', 'わら')}っても`
    expect(sungReadingsOfLine(line, 'itsuka kimi ga waratte mo')).toEqual([[3, '君', 'きみ']])
    expect(sungReadingsOfLine(line, 'Itsuka kimi ga waratte mo.')).toEqual([[3, '君', 'きみ']])
  })

  it('knows the particles that are written one way and said another', () => {
    const line = `${mark('君', 'くん')}は${mark('海', 'うみ')}へ${mark('花', 'はな')}を`
    expect(sungReadingsOfLine(line, 'ki mi wa u mi e ha na wo')).toEqual([[0, '君', 'きみ']])
    expect(sungReadingsOfLine(line, 'kimi ha umi he hana o')).toEqual([[0, '君', 'きみ']])
  })

  it('keeps the analysis where the romaji reads kanji the borrowed way', () => {
    // A converter's romaji: 春 before another noun as "shun", 遮った as "sha tta", 名 as "mei".
    expect(sungReadingsOfLine(`もう${mark('春', 'はる')}${mark('祭', 'まつ')}り`, 'mo u shu n ma tsu ri')).toEqual([])
    expect(sungReadingsOfLine(`${mark('光', 'ひかり')}を${mark('遮', 'さえぎ')}った`, 'hi ka ri wo sha tta')).toEqual([])
    expect(sungReadingsOfLine(`${mark('名', 'な')}もない${mark('花', 'はな')}`, 'me i mo na i ha na')).toEqual([])
    expect(verdicts(`${mark('光', 'ひかり')}を${mark('遮', 'さえぎ')}った`, 'hi ka ri wo sha tta')).toEqual(['遮:しゃ=kept'])
  })

  it('keeps the analysis between two native readings, and for kanji read two ways in the same place', () => {
    expect(sungReadingsOfLine(`${mark('身体', 'からだ')}を`, 'shi n ta i wo')).toEqual([])
    expect(sungReadingsOfLine(`${mark('箱', 'はこ')}を${mark('開', 'あ')}けて`, 'ha ko wo hi ra ke te')).toEqual([])
    expect(sungReadingsOfLine(`${mark('何', 'なん')}だって`, 'na ni da tte')).toEqual([])
    expect(sungReadingsOfLine(`${mark('眠', 'ねむ')}っている${mark('様', 'よう')}で`, 'ne mu tte i ru sa ma de')).toEqual([])
    // ぬく of 温もり is a native word in the shape of a borrowed one.
    expect(sungReadingsOfLine(`${mark('指', 'ゆび')}の${mark('温', 'ぬく')}もり`, 'yu bi no a ta ta mo ri')).toEqual([])
  })

  it('does not take a reading that differs in voicing or in how a small kana is spelled', () => {
    expect(sungReadingsOfLine(`${mark('君', 'きみ')}の${mark('声', 'ごえ')}`, 'ki mi no ko e')).toEqual([])
    expect(sungReadingsOfLine(`${mark('逆', 'ぎゃく')}に`, 'gi ya ku ni')).toEqual([])
    // A long vowel or a doubled consonant spelled another way is the same reading.
    expect(sungCandidatesOfLine(`${mark('今日', 'きょう')}も${mark('学校', 'がっこう')}`, 'kyo mo gakko')).toEqual([])
  })

  it('gives kanji the analysis could not read the reading of the romaji', () => {
    expect(sungReadingsOfLine(`${mark('森', 'もり')}も騒めく`, 'mo ri mo za wa me ku')).toEqual([[2, '騒', 'ざわ']])
  })

  it('does not give unread kanji at the ends of a line the words of another line', () => {
    expect(sungReadingsOfLine(`騒めく${mark('街', 'まち')}`, 'ne e za wa me ku ma chi')).toEqual([])
    expect(sungReadingsOfLine(`${mark('街', 'まち')}が騒`, 'ma chi ga za wa da yo')).toEqual([])
    // A reading of its own length is taken there too.
    expect(sungReadingsOfLine(`この${mark('窓', 'まど')}は たたく霰`, 'ko no ma do wa ta ta ku a ra re')).toEqual([[8, '霰', 'あられ']])
    expect(sungReadingsOfLine(`騒めく${mark('街', 'まち')}`, 'za wa me ku ma chi')).toEqual([[0, '騒', 'ざわ']])
  })

  it('takes the native name of a compound, and not a compound with one kanji read another way', () => {
    expect(sungReadingsOfLine(`${mark('他人', 'たにん')}の${mark('庭', 'にわ')}`, 'hi to no ni wa')).toEqual([[0, '他人', 'ひと']])
    expect(sungReadingsOfLine(`${mark('子供', 'こども')}の${mark('悪戯', 'あくぎ')}を`, 'ko do mo no i ta zu ra wo')).toEqual([[3, '悪戯', 'いたずら']])
    expect(sungReadingsOfLine(`その${mark('本音', 'ほんね')}を`, "so no ho n'o to wo")).toEqual([])
    expect(sungReadingsOfLine(`${mark('今日', 'きょう')}は`, 'ko n ni chi wa')).toEqual([])
  })

  it('takes one kana against a reading that can only be borrowed', () => {
    expect(sungReadingsOfLine(`${mark('右', 'みぎ')}の${mark('手', 'しゅ')}を${mark('振', 'ふ')}る`, 'mi gi no te wo fu ru')).toEqual([[2, '手', 'て']])
  })

  it('takes nothing from a line whose romaji holds more words than the line', () => {
    // Two lines of the song in one row of romaji.
    const line = `${mark('君', 'くん')}が${mark('笑', 'わら')}うように`
    expect(sungReadingsOfLine(line, 'do u ka ki mi ga wa ra u yo u ni')).toEqual([])
    expect(verdicts(line, 'do u ka ki mi ga wa ra u yo u ni')).toEqual(['君:どうかきみ=more'])
    // The same when the analysis read the kanji well: their reading with other words before it.
    expect(verdicts(`${mark('君', 'きみ')}が${mark('笑', 'わら')}うように`, 'do u ka ki mi ga wa ra u yo u ni')).toEqual(['君:どうかきみ=more'])
    // A short word of another line, at the end of this one.
    expect(sungReadingsOfLine(`それは${mark('君', 'くん')}`, 'so re wa ki mi da yo')).toEqual([])
    // Inside the line a reading may be longer by as much as a native word is.
    expect(sungReadingsOfLine(`${mark('花', 'はな')}の${mark('都', 'と')}を${mark('離', 'はな')}れて`, 'ha na no mi ya ko wo ha na re te')).toEqual([[2, '都', 'みやこ']])
    // The line's own reading with one kana more is a particle taken in.
    expect(sungReadingsOfLine(`${mark('僕', 'ぼく')}、${mark('歌', 'うた')}う`, 'bo ku o u ta u')).toEqual([])
  })

  it('takes nothing when the romaji is not this line', () => {
    const line = `${mark('君', 'くん')}の${mark('名前', 'なまえ')}を`
    expect(sungReadingsOfLine(line, 'sa yo na ra')).toEqual([])
    expect(sungReadingsOfLine(line, '')).toEqual([])
    // Kana left in the romaji: not romaji.
    expect(sungReadingsOfLine(line, 'きみ no namae wo')).toEqual([])
    // A figure is read out and nothing says how.
    expect(sungReadingsOfLine(`3${mark('月', 'がつ')}の${mark('君', 'くん')}`, 'sa n ga tsu no ki mi')).toEqual([])
    // No kanji, nothing to read.
    expect(sungReadingsOfLine('ねえ ねえ', 'nee nee')).toEqual([])
  })

  it('does not decide between kanji side by side that are both read otherwise', () => {
    expect(sungReadingsOfLine(`${mark('一', 'いち')}${mark('房', 'ぼう')}の`, 'hi to fu sa no')).toEqual([])
    // A neighbour read as expected in a single letter does not say where the reading ends.
    expect(sungReadingsOfLine(`${mark('憂', 'う')}${mark('憂', 'う')}${mark('憂', 'うれい')}`, 'u re i u re i u re i')).toEqual([])
  })

  it('keeps Latin words and loanwords of the line as places the romaji must spell', () => {
    expect(sungReadingsOfLine(`${mark('君', 'くん')}とファイト love`, 'ki mi to fa i to LOVE')).toEqual([[0, '君', 'きみ']])
    expect(sungReadingsOfLine(`ラッキーな${mark('今', 'こん')}`, 'ra kkii na i ma')).toEqual([[5, '今', 'いま']])
    // An m before b, m or p is read as the romaji may write an n there, in the line's own letters too.
    expect(sungReadingsOfLine(`${mark('君', 'くん')}とsummer`, 'ki mi to summer')).toEqual([[0, '君', 'きみ']])
    expect(sungReadingsOfLine(`${mark('君', 'くん')}と${mark('新聞', 'しんぶん')}`, 'ki mi to shi m bu n')).toEqual([[0, '君', 'きみ']])
  })

  it('gives no reading the dictionary job would refuse, and looks at nothing far longer than a line', () => {
    const long = `${'君'.repeat(21)}の`
    expect(sungReadingsOfLine(long, `a${'ka'.repeat(12)}no`)).toEqual([])
    expect(sungReadingsOfLine(`${mark('君', 'くん')}が`, `ki mi ga ${'la '.repeat(2100)}`)).toEqual([])
  })
})

describe('the marked line with its sung readings', () => {
  const line = `あの${mark('夜', 'よる')}${mark('君', 'くん')}が`
  it('puts a reading on the kanji it names', () => {
    expect(rubyOfMarked(withSungReadings(line, [[3, '君', 'きみ']]))).toEqual([{ text: 'あの' }, { text: '夜', reading: 'よる' }, { text: '君', reading: 'きみ' }, { text: 'が' }])
    expect(withSungReadings(line, undefined)).toBe(line)
    expect(withSungReadings(line, [])).toBe(line)
  })
  it('leaves out a reading whose kanji are not there', () => {
    // Another place, other kanji: the line was edited or is cut into words another way.
    expect(withSungReadings(line, [[2, '君', 'きみ']])).toBe(line)
    expect(withSungReadings(line, [[3, '僕', 'きみ']])).toBe(line)
    expect(withSungReadings(line, [[2, '夜君', 'やくん']])).toBe(line)
  })
  it('reads kanji that had no reading', () => {
    expect(rubyOfMarked(withSungReadings(`${mark('森', 'もり')}も騒めく`, [[2, '騒', 'ざわ']]))).toEqual([{ text: '森', reading: 'もり' }, { text: 'も' }, { text: '騒', reading: 'ざわ' }, { text: 'めく' }])
  })
  it('writes the sung kanji in kana for the line the romaji is made from', () => {
    expect(sungText(line, [[3, '君', 'きみ']])).toBe('あの夜きみが')
    expect(sungText(line, undefined)).toBe('あの夜君が')
  })
})

describe('the sung readings of a song', () => {
  const chorus = `${mark('君', 'くん')}の${mark('声', 'こえ')}`, verse = `${mark('今', 'こん')}${mark('確', 'たし')}かに`
  it('keeps them under the text of the line', () => {
    const song = sungReadingsOfSong(['君の声', '今確かに', 'ねえ'], [chorus, verse, 'ねえ'], ['ki mi no ko e', 'i ma ta shi ka ni', 'nee'])
    expect(song).toEqual({ 君の声: [[0, '君', 'きみ']], 今確かに: [[0, '今', 'いま']] })
    expect(sungOfLine(song, '君の声')).toEqual([[0, '君', 'きみ']])
    expect(sungOfLine(song, 'ねえ')).toBeUndefined()
    // A line of the lyrics may be named like something every object has.
    expect(sungOfLine(song, 'constructor')).toBeUndefined()
    expect(sungOfLine(undefined, '君の声')).toBeUndefined()
  })
  it('keeps for a line sung several times what most of its rows give', () => {
    const texts = ['君の声', '君の声', '君の声'], marked = [chorus, chorus, chorus]
    expect(sungReadingsOfSong(texts, marked, ['ki mi no ko e', 'ku n no ko e', 'ki mi no ko e'])).toEqual({ 君の声: [[0, '君', 'きみ']] })
    expect(sungReadingsOfSong(texts, marked, ['ki mi no ko e', 'ku n no ko e', 'ku n no ko e'])).toEqual({})
    // A row the romaji does not have is not a row that disagrees.
    expect(sungReadingsOfSong(texts, marked, ['ki mi no ko e', undefined, ''])).toEqual({ 君の声: [[0, '君', 'きみ']] })
  })
  it('is empty when the romaji reads the song as the analysis does', () => {
    expect(sungReadingsOfSong(['君の声'], [`${mark('君', 'きみ')}の${mark('声', 'こえ')}`], ['ki mi no ko e'])).toEqual({})
  })
})

describe('a verb in its old attributive form', () => {
  it('keeps the stem the reading rules gave it against a converter that reads the modern verb', () => {
    expect(sungReadingsOfLine(`${mark('空', 'そら')}は${mark('晴', 'は')}るる`, 'so ra wa ha re ru ru')).toEqual([])
    expect(sungReadingsOfLine(`${mark('月', 'つき')}${mark('冴', 'さ')}ゆる`, 'tsu ki sa e yu ru')).toEqual([])
    // Another verb whose one kana the romaji makes two is still heard.
    expect(sungReadingsOfLine(`${mark('足', 'あし')}を${mark('留', 'と')}める`, 'a shi wo to do me ru')).toEqual([[2, '留', 'とど']])
  })
})

describe('sung readings taken under earlier reading rules', () => {
  it('stand where the analysis still cannot read the kanji, or still reads them the borrowed way', () => {
    expect(standingSungReadings(`${mark('森', 'もり')}も囀る`, [[2, '囀', 'さえず']])).toEqual([[2, '囀', 'さえず']])
    expect(standingSungReadings(`あの${mark('夜', 'よる')}${mark('君', 'くん')}が`, [[3, '君', 'きみ']])).toEqual([[3, '君', 'きみ']])
    expect(standingSungReadings(`${mark('他人', 'たにん')}の${mark('庭', 'にわ')}`, [[0, '他人', 'ひと']])).toEqual([[0, '他人', 'ひと']])
  })
  it('give way where the analysis now reads the kanji itself', () => {
    // Read by a rule since: the same reading needs no record, another one was a converter's guess at kanji then unread.
    expect(standingSungReadings(`${mark('森', 'もり')}も${mark('騒', 'ざわ')}めく`, [[2, '騒', 'ざわ']])).toEqual([])
    expect(standingSungReadings(`${mark('森', 'もり')}も${mark('騒', 'ざわ')}めく`, [[2, '騒', 'そう']])).toEqual([])
    expect(standingSungReadings(`あの${mark('夜', 'よる')}${mark('君', 'きみ')}が`, [[3, '君', 'きみ']])).toEqual([])
    // A native reading of the analysis is not replaced by another one.
    expect(standingSungReadings(`${mark('箱', 'はこ')}を${mark('開', 'あ')}けて`, [[2, '開', 'ひら']])).toEqual([])
  })
  it('leave out a reading whose kanji are not at that place, and are nothing without readings', () => {
    expect(standingSungReadings(`あの${mark('夜', 'よる')}${mark('君', 'くん')}が`, [[2, '君', 'きみ']])).toEqual([])
    expect(standingSungReadings(`あの${mark('夜', 'よる')}`, undefined)).toEqual([])
    expect(standingSungReadings(`あの${mark('夜', 'よる')}`, [])).toEqual([])
  })
})
