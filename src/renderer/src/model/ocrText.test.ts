import { describe, expect, it } from 'vitest'
import { allText, distToQuad, inQuad, layoutText, textOfRange, wordAt } from './ocrText'

// Two lines: "Hello big world" at y 10..30, "Привет мир" at y 50..70.
const box = (x: number, y: number, w: number, h: number) => [x, y, x + w, y, x + w, y + h, x, y + h]
const result = {
  lines: [
    {
      text: 'Hello big world',
      box: box(10, 10, 200, 20),
      words: [
        { text: 'Hello', box: box(10, 10, 50, 20), conf: 0.99 },
        { text: 'big', box: box(70, 10, 30, 20), conf: 0.98 },
        { text: 'world', box: box(110, 10, 100, 20), conf: 0.97 }
      ]
    },
    {
      text: 'Привет мир',
      box: box(10, 50, 120, 20),
      words: [
        { text: 'Привет', box: box(10, 50, 70, 20), conf: 0.95 },
        { text: 'мир', box: box(90, 50, 40, 20), conf: 0.9 }
      ]
    }
  ]
}

describe('ocrText', () => {
  const layout = layoutText(result)

  it('lays the words out in reading order, offset by the read area', () => {
    expect(layout.words.map((w) => w.text)).toEqual(['Hello', 'big', 'world', 'Привет', 'мир'])
    expect(layout.lines.map((l) => [l.first, l.last])).toEqual([
      [0, 2],
      [3, 4]
    ])
    const moved = layoutText(result, 100, 200)
    expect(moved.words[0].quad[0]).toEqual({ x: 110, y: 210 })
  })

  it('skips empty words and lines', () => {
    const l = layoutText({ lines: [{ text: ' ', box: box(0, 0, 5, 5), words: [{ text: ' ', box: box(0, 0, 5, 5), conf: 1 }] }, ...result.lines] })
    expect(l.lines).toHaveLength(2)
    expect(l.words[0].text).toBe('Hello')
  })

  it('tests points against quads, also rotated ones', () => {
    const diamond = [
      { x: 10, y: 0 },
      { x: 20, y: 10 },
      { x: 10, y: 20 },
      { x: 0, y: 10 }
    ]
    expect(inQuad({ x: 10, y: 10 }, diamond)).toBe(true)
    expect(inQuad({ x: 1, y: 1 }, diamond)).toBe(false)
    expect(distToQuad({ x: 10, y: 10 }, diamond)).toBe(0)
    expect(distToQuad({ x: 30, y: 10 }, diamond)).toBeCloseTo(10)
  })

  it('finds the word at a point: on it, between words of a line, or the nearest one nearby', () => {
    expect(wordAt(layout, { x: 80, y: 20 })).toBe(1)
    // The gap between "Hello" and "big" (x 60..70): the nearer word of that line.
    expect(wordAt(layout, { x: 62, y: 20 })).toBe(0)
    expect(wordAt(layout, { x: 68, y: 20 })).toBe(1)
    // Below the second line: the nearest word within the distance, else none.
    expect(wordAt(layout, { x: 100, y: 75 }, 10)).toBe(4)
    expect(wordAt(layout, { x: 500, y: 500 }, 10)).toBe(-1)
    expect(wordAt(layout, { x: 500, y: 500 })).toBe(2)
  })

  it('copies a range of words: whole lines as written, parts joined by spaces, lines by breaks', () => {
    expect(textOfRange(layout, 1, 1)).toBe('big')
    expect(textOfRange(layout, 2, 1)).toBe('big world')
    expect(textOfRange(layout, 1, 3)).toBe('big world\nПривет')
    expect(textOfRange(layout, 0, 4)).toBe('Hello big world\nПривет мир')
    expect(allText(layout)).toBe('Hello big world\nПривет мир')
    expect(textOfRange(layoutText({ lines: [] }), 0, 3)).toBe('')
  })
})
