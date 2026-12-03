import { SIMPLIFIED_FORMS, TRADITIONAL_FORMS } from './chinese-forms-table'

/**
 * Pairs the system's table leaves alone, each traditional or variant character followed by the form used here.
 * They are the characters with more than one simplified form by meaning (後 / 后, 乾 / 干) and older variants
 * (爲, 衆, 峯). For comparing names it does not matter which form is right in a given word, only that both
 * sides of a comparison come out the same.
 */
const MORE_FORMS = '後后乾干幹干於于嚐尝彷仿癒愈夥伙覆复摺折徵征慾欲蹟迹舖铺廻回麯曲甯宁祂他牠它妳你衆众爲为啓启羣群峯峰綫线麪面牀床竈灶擡抬擧举僞伪敎教衞卫鎭镇麼么麽么鍾钟锺钟' // i18n-ignore: a character table, not interface text

let forms: Map<string, string> | undefined

function formsTable() {
  if (forms) return forms
  forms = new Map()
  const traditional = [...TRADITIONAL_FORMS]
  const simplified = [...SIMPLIFIED_FORMS]
  traditional.forEach((character, index) => forms!.set(character, simplified[index]))
  const more = [...MORE_FORMS]
  for (let index = 0; index + 1 < more.length; index += 2) forms.set(more[index], more[index + 1])
  return forms
}

const HAN = /[一-鿿]/

/**
 * The text with its traditional Chinese characters written the simplified way: 周杰倫 becomes 周杰伦.
 *
 * Meant for comparing titles and names, never for text that is shown: the same song is listed as 陳奕迅 / 十年 by
 * Spotify and as 陈奕迅 by a Chinese lyric source, and compared character by character the two share one of three.
 * Japanese text passes through it as well (東 becomes 东); both sides of a comparison are folded alike, so that
 * changes nothing between them.
 */
export function simplifiedForm(text: string): string {
  if (!HAN.test(text)) return text
  const table = formsTable()
  let folded = ''
  for (const character of text) folded += table.get(character) ?? character
  return folded
}
