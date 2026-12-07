import { describe, expect, it } from 'vitest'
import books from '../../content/data/books.json'
import library from '../../content/data/library.json'
import { getBookEntries, getBookIsbn, getLibraryEntries, getBookProgress, getBookRating, getBookShelfGroups, getBookStatus, getBookYearSummaries, joinLibraryAndReading, searchLibrary, sortOwnedLibrary, type LibraryBook, type ReadingBook } from './books'

const book = (overrides: Partial<Parameters<typeof getBookProgress>[0]> = {}) => ({
  title: 'Example', author: 'Author', yearRead: 2026, genre: 'fiction', format: 'novel', language: 'English',
  totalPages: 200, currentPage: 0, noteEn: '', noteDe: '', ...overrides,
})

describe('book progress', () => {
  it('calculates and caps progress', () => {
    expect(getBookProgress(book({ currentPage: 50 }))).toBe(25)
    expect(getBookProgress(book({ currentPage: 300 }))).toBe(100)
  })

  it('classifies finished, reading, and not-started books', () => {
    expect(getBookStatus(book({ dateEnded: '2026-02-01', currentPage: 180 }))).toBe('finished')
    expect(getBookStatus(book({ dateStarted: '2026-02-01', currentPage: 20 }))).toBe('reading')
    expect(getBookStatus(book())).toBe('notStarted')
  })
})

describe('book ratings', () => {
  it('accepts quarter-star ratings only for finished books', () => {
    expect(getBookRating(book({ dateEnded: '2026-02-01', rating: 4.25 }))).toBe(4.25)
    expect(getBookRating(book({ dateEnded: '2026-02-01', rating: 4.2 }))).toBeUndefined()
    expect(getBookRating(book({ currentPage: 20, rating: 4.25 }))).toBeUndefined()
  })
})

describe('book ISBN routes', () => {
  it('normalizes separators while preserving leading zeros and ISBN-10 X', () => {
    expect(getBookIsbn(book({ isbn: '978-0-593-33483-6' }))).toBe('9780593334836')
    expect(getBookIsbn(book({ isbn: ' 0-8044-2957-x ' }))).toBe('080442957X')
    expect(getBookIsbn(book({ isbn: '978 1784706289' }))).toBe('9781784706289')
  })

  it.each([undefined, '', '123', '978/1784706289', '../9781784706289', 'XXXXXXXXXX'])('rejects unusable ISBN %s', (isbn) => {
    expect(() => getBookIsbn(book({ isbn }))).toThrow('needs a valid ISBN')
  })

  it('rejects duplicate normalized ISBNs', () => {
    expect(() => getBookEntries([
      book({ isbn: '978-0-593-33483-6' }),
      book({ isbn: '9780593334836', title: 'Duplicate' }),
    ])).toThrow('Duplicate book ISBN 9780593334836')
  })

  it('generates one unique route per recorded book without changing its data', () => {
    const merged = joinLibraryAndReading(library as LibraryBook[], books as ReadingBook[])
    const entries = getBookEntries(merged.filter((book) => book.yearRead > 0))
    expect(entries).toHaveLength(books.length)
    expect(new Set(entries.map((entry) => entry.isbn)).size).toBe(books.length)
    expect(entries.map((entry) => entry.isbn)).toContain('9781789096491')
  })
})

describe('book shelf groups', () => {
  it('separates remaining books into newest-first years without repeating reading books', () => {
    const reading = book({ title: 'Reading', dateStarted: '2026-10-31', currentPage: 22 })
    const older = book({ title: 'Older', yearRead: 2025, currentPage: 200 })
    const newer = book({ title: 'Newer', yearRead: 2026, currentPage: 200 })
    const alsoOlder = book({ title: 'Also older', yearRead: 2025, currentPage: 200 })
    const groups = getBookShelfGroups([older, reading, newer, alsoOlder])
    const years = getBookYearSummaries(groups.remaining).reverse()
    expect(groups.reading).toEqual([reading])
    expect(years.map((summary) => summary.year)).toEqual([2026, 2025])
    expect(years.map((summary) => summary.books)).toEqual([[newer], [older, alsoOlder]])
    expect(years[0]).toEqual({ year: 2026, books: [newer], finishedCount: 1 })
    expect(years.flatMap((summary) => summary.books)).not.toContain(reading)
    expect(getBookYearSummaries([])).toEqual([])
  })

  it('omits the reading group when all books are finished or not started', () => {
    const finished = book({ dateStarted: '2026-10-01', currentPage: 200 })
    const ended = book({ dateStarted: '2026-10-02', dateEnded: '2026-10-03', currentPage: 20 })
    const unread = book()
    expect(getBookShelfGroups([finished, ended, unread])).toEqual({ reading: [], remaining: [unread, ended, finished] })
    expect(getBookShelfGroups([])).toEqual({ reading: [], remaining: [] })
  })

  it('partitions multiple reading books without duplicates and preserves status/date ordering', () => {
    const readingBooks = Array.from({ length: 4 }, (_, index) => book({
      title: `Reading ${index}`, dateStarted: `2026-10-${10 + index}`, currentPage: 22,
    }))
    const finished = book({ title: 'Finished', dateEnded: '2026-10-01' })
    const unread = book({ title: 'Unread' })
    const input = [finished, ...readingBooks, unread]
    const groups = getBookShelfGroups(input)
    expect(groups.reading).toEqual([...readingBooks].reverse())
    expect(groups.remaining).toEqual([unread, finished])
    expect(new Set([...groups.reading, ...groups.remaining]).size).toBe(input.length)
    expect(input[0]).toBe(finished)
  })

  it('records Invisible Women as currently reading at page 22, started 31 October 2026', () => {
    const merged = joinLibraryAndReading(library as LibraryBook[], books as ReadingBook[])
    const entry = getBookEntries(merged).find((entry) => entry.isbn === '9781784706289')
    expect(entry?.book).toMatchObject({ title: 'Invisible Women', currentPage: 22, totalPages: 432, dateStarted: '2026-10-31' })
    expect(getBookShelfGroups(merged).reading).toEqual([entry!.book])
    expect(getBookStatus(entry!.book)).toBe('reading')
    expect(getBookProgress(entry!.book)).toBe(5)
  })
})

describe('owned library', () => {
  it('joins canonical inventory metadata with reading records by normalized ISBN', () => {
    const entries = getLibraryEntries(library as LibraryBook[])
    const merged = joinLibraryAndReading(library as LibraryBook[], books as ReadingBook[])
    expect(entries).toHaveLength(library.length)
    expect(merged).toHaveLength(library.length)
    expect(merged.find((book) => book.isbn === '9781789096491')).toMatchObject({
      title: 'Later',
      rating: 4,
      dateEnded: '2026-11-21',
    })
    expect(merged.find((book) => book.isbn === '9780241335536')).toMatchObject({
      title: 'Heroes of Olympus: The Son of Neptune',
      author: 'Rick Riordan',
      language: 'English',
      totalPages: 519,
      currentPage: 0,
    })
  })

  it('searches title, author, and ISBN and rejects duplicate library ISBNs', () => {
    const merged = joinLibraryAndReading(library as LibraryBook[], books as ReadingBook[])
    expect(searchLibrary(merged, 'Stephen King').map((book) => book.title)).toEqual(['Later'])
    expect(searchLibrary(merged, '978 1784706289').map((book) => book.title)).toEqual(['Invisible Women'])
    expect(searchLibrary(merged, 'borderland').map((book) => book.title)).toEqual(expect.arrayContaining([
      'Alice in Borderland, Vol. 1',
      'Alice in Borderland: Doppelband-Edition 2',
    ]))
    expect(() => getLibraryEntries([
      library[0] as LibraryBook,
      { ...(library[0] as LibraryBook), isbn: '978-1-7890-9649-1', title: 'Duplicate' },
    ])).toThrow('Duplicate library ISBN')
  })

  it('sorts the owned library alphabetically by title and includes new language editions', () => {
    const merged = joinLibraryAndReading(library as LibraryBook[], books as ReadingBook[])
    const sorted = sortOwnedLibrary(merged)
    expect(sorted.map((book) => book.title)).toEqual(sorted.map((book) => book.title).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })))
    expect(sorted.find((book) => book.isbn === '9783551623843')).toMatchObject({
      title: 'Alice in Borderland: Doppelband-Edition 2',
      author: 'Haro Aso',
      language: 'German',
    })
  })

  it('rejects duplicate reading records instead of silently overwriting one', () => {
    const reading = books[0] as ReadingBook
    const normalizedDuplicate = `978-${reading.isbn.slice(3, 4)}-${reading.isbn.slice(4, 9)}-${reading.isbn.slice(9)}`
    expect(() => joinLibraryAndReading(library as LibraryBook[], [
      reading,
      { ...reading, isbn: normalizedDuplicate },
    ])).toThrow('Duplicate reading ISBN')
  })
})
