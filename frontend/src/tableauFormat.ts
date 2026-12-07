// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
type TokenKind = 'digit' | 'literal' | 'decimal' | 'comma' | 'percent' | 'exponent'

interface Token {
  kind: TokenKind
  text: string
}

interface Decimal {
  /** A non-negative integer without leading or trailing zeroes, except "0". */
  digits: string
  /** The represented value is digits * 10^exponent. */
  exponent: number
}

interface FixedParts {
  integer: string
  fraction: string
}

/**
 * Format a number using Tableau's Excel-style number-format patterns.
 *
 * Rounding is performed on decimal digits rather than with toFixed so that
 * ties are consistently rounded half away from zero.
 */
export function formatTableauNumber(
  value: number | null | undefined,
  fmt: string,
): string {
  if (value === null || value === undefined) {
    return 'Null'
  }
  if (!Number.isFinite(value)) {
    return String(value)
  }

  let pattern = fmt
  if (pattern.charAt(0) === 'c') {
    pattern = pattern.slice(1)
  }
  if (pattern.length === 0) {
    return formatPlainNumber(value)
  }

  const sections = splitSections(pattern)
  const negative = value < 0
  const zero = value === 0

  let sectionIndex = 0
  if (zero && sections.length >= 3) {
    sectionIndex = 2
  } else if (negative && sections.length >= 2) {
    sectionIndex = 1
  }

  const section = sections[sectionIndex] ?? ''
  const magnitude = negative ? Math.abs(value) : value
  const automaticNegativeSign = negative && sections.length === 1

  return renderSection(section, magnitude, automaticNegativeSign)
}

function renderSection(
  section: string,
  value: number,
  automaticNegativeSign: boolean,
): string {
  const tokens = tokenize(section)
  const exponentIndex = tokens.findIndex((token) => token.kind === 'exponent')
  const mantissaEnd = exponentIndex >= 0 ? exponentIndex : tokens.length

  const digitIndices: number[] = []
  for (let i = 0; i < mantissaEnd; i += 1) {
    if (tokens[i].kind === 'digit') {
      digitIndices.push(i)
    }
  }

  // A section without digit placeholders, such as the zero section "-",
  // consists entirely of literal text.
  if (digitIndices.length === 0) {
    return renderAffix(tokens, 0, tokens.length, false)
  }

  const firstDigit = digitIndices[0]
  const lastDigit = digitIndices[digitIndices.length - 1]

  let decimalIndex = -1
  for (let i = 0; i < mantissaEnd; i += 1) {
    if (
      tokens[i].kind === 'decimal' &&
      digitIndices.some((digitIndex) => digitIndex > i)
    ) {
      decimalIndex = i
      break
    }
  }

  const integerPlaceholders: Token[] = []
  const fractionPlaceholders: Token[] = []
  for (const digitIndex of digitIndices) {
    if (decimalIndex >= 0 && digitIndex > decimalIndex) {
      fractionPlaceholders.push(tokens[digitIndex])
    } else {
      integerPlaceholders.push(tokens[digitIndex])
    }
  }

  let grouping = false
  for (let i = firstDigit + 1; i < lastDigit; i += 1) {
    if (
      tokens[i].kind === 'comma' &&
      (decimalIndex < 0 || i < decimalIndex)
    ) {
      grouping = true
      break
    }
  }

  // Commas following the final mantissa placeholder are scaling commas.
  let scalingCommas = 0
  for (let i = lastDigit + 1; i < mantissaEnd; i += 1) {
    if (tokens[i].kind === 'comma') {
      scalingCommas += 1
    }
  }

  let percentCount = 0
  for (const token of tokens) {
    if (token.kind === 'percent') {
      percentCount += 1
    }
  }

  const decimal = parseDecimal(value)
  const scaledDecimal: Decimal = {
    digits: decimal.digits,
    exponent:
      decimal.exponent + percentCount * 2 - scalingCommas * 3,
  }

  const coreStart =
    decimalIndex >= 0
      ? Math.min(firstDigit, decimalIndex)
      : firstDigit
  const prefix = renderAffix(tokens, 0, coreStart, false)

  let numeric: string
  let suffix: string

  if (exponentIndex >= 0) {
    numeric = formatScientific(
      scaledDecimal,
      integerPlaceholders,
      fractionPlaceholders,
      tokens[exponentIndex],
    )
    suffix = renderAffix(
      tokens,
      exponentIndex + 1,
      tokens.length,
      false,
    )
  } else {
    const rounded = roundToFixed(
      scaledDecimal,
      fractionPlaceholders.length,
    )
    numeric = formatFixedParts(
      rounded,
      integerPlaceholders,
      fractionPlaceholders,
      grouping,
    )
    // All unquoted commas here are trailing scaling commas and produce no
    // output. Quoted commas are literal tokens and are still rendered.
    suffix = renderAffix(tokens, lastDigit + 1, tokens.length, true)
  }

  return (
    (automaticNegativeSign ? '-' : '') +
    prefix +
    numeric +
    suffix
  )
}

function formatScientific(
  decimal: Decimal,
  integerPlaceholders: Token[],
  fractionPlaceholders: Token[],
  exponentToken: Token,
): string {
  const fractionDigits = fractionPlaceholders.length
  let scientificExponent = 0
  let rounded: FixedParts

  if (decimal.digits === '0') {
    rounded = roundToFixed(decimal, fractionDigits)
  } else {
    scientificExponent =
      decimal.digits.length - 1 + decimal.exponent

    // Dividing by 10^scientificExponent leaves the decimal point after the
    // first significant digit.
    const mantissa: Decimal = {
      digits: decimal.digits,
      exponent: 1 - decimal.digits.length,
    }
    rounded = roundToFixed(mantissa, fractionDigits)

    // Rounding 9.99... can produce 10.00..., requiring one more exponent.
    if (rounded.integer.length > 1) {
      scientificExponent += 1
      rounded = {
        integer: '1',
        fraction: '0'.repeat(fractionDigits),
      }
    }
  }

  const mantissa = formatFixedParts(
    rounded,
    integerPlaceholders,
    fractionPlaceholders,
    false,
  )

  const exponentPlaceholders = exponentToken.text.slice(2)
  let exponentZeroes = 0
  for (const placeholder of exponentPlaceholders) {
    if (placeholder === '0') {
      exponentZeroes += 1
    }
  }

  const exponentDigits = Math.abs(scientificExponent)
    .toString()
    .padStart(exponentZeroes, '0')
  const exponentSign =
    scientificExponent < 0
      ? '-'
      : exponentToken.text.charAt(1) === '+'
        ? '+'
        : ''

  return (
    mantissa +
    exponentToken.text.charAt(0) +
    exponentSign +
    exponentDigits
  )
}

function formatFixedParts(
  parts: FixedParts,
  integerPlaceholders: Token[],
  fractionPlaceholders: Token[],
  grouping: boolean,
): string {
  let integer = parts.integer
  let fraction = parts.fraction

  let minimumIntegerDigits = 0
  for (const placeholder of integerPlaceholders) {
    if (placeholder.text === '0') {
      minimumIntegerDigits += 1
    }
  }

  if (minimumIntegerDigits > 0) {
    integer = integer.padStart(minimumIntegerDigits, '0')
  } else if (
    integer === '0' &&
    (integerPlaceholders.length > 0 || fractionPlaceholders.length > 0)
  ) {
    integer = ''
  }

  // A trailing zero is omitted only while its corresponding placeholder is
  // the optional "#" placeholder.
  let fractionEnd = fraction.length
  while (
    fractionEnd > 0 &&
    fractionPlaceholders[fractionEnd - 1].text === '#' &&
    fraction[fractionEnd - 1] === '0'
  ) {
    fractionEnd -= 1
  }
  fraction = fraction.slice(0, fractionEnd)

  // Avoid returning an empty numeric result for a pattern such as "#".
  if (integer.length === 0 && fraction.length === 0) {
    integer = '0'
  }

  if (grouping) {
    integer = groupThousands(integer)
  }

  return integer + (fraction.length > 0 ? '.' + fraction : '')
}

/**
 * Convert a finite non-negative number to a decimal representation. Using
 * Number.toString gives the shortest decimal representation and avoids the
 * binary floating-point surprises of multiplying before rounding.
 */
function parseDecimal(value: number): Decimal {
  const text = value.toString().toLowerCase()
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(text)

  // Every finite non-negative JavaScript number matches the expression above.
  if (match === null) {
    return { digits: '0', exponent: 0 }
  }

  const fraction = match[2] ?? ''
  let digits = (match[1] + fraction).replace(/^0+/, '')
  if (digits.length === 0) {
    return { digits: '0', exponent: 0 }
  }

  let exponent =
    (match[3] ? Number(match[3]) : 0) - fraction.length

  while (digits.endsWith('0')) {
    digits = digits.slice(0, -1)
    exponent += 1
  }

  return { digits, exponent }
}

/** Round a non-negative decimal to a fixed number of fractional digits. */
function roundToFixed(
  decimal: Decimal,
  fractionDigits: number,
): FixedParts {
  if (decimal.digits === '0') {
    return {
      integer: '0',
      fraction: '0'.repeat(fractionDigits),
    }
  }

  const shift = decimal.exponent + fractionDigits
  let rounded: string

  if (shift >= 0) {
    rounded = decimal.digits + '0'.repeat(shift)
  } else {
    const discardedDigits = -shift

    if (discardedDigits < decimal.digits.length) {
      const keptEnd = decimal.digits.length - discardedDigits
      const kept = decimal.digits.slice(0, keptEnd)
      const firstDiscarded = decimal.digits.charAt(keptEnd)
      rounded =
        firstDiscarded >= '5' ? incrementDecimal(kept) : kept
    } else if (discardedDigits === decimal.digits.length) {
      rounded = decimal.digits.charAt(0) >= '5' ? '1' : '0'
    } else {
      rounded = '0'
    }
  }

  if (fractionDigits === 0) {
    return { integer: rounded, fraction: '' }
  }

  if (rounded.length <= fractionDigits) {
    rounded = rounded.padStart(fractionDigits + 1, '0')
  }

  const integerEnd = rounded.length - fractionDigits
  return {
    integer: rounded.slice(0, integerEnd),
    fraction: rounded.slice(integerEnd),
  }
}

function incrementDecimal(digits: string): string {
  const result = digits.split('')
  let carry = 1

  for (let i = result.length - 1; i >= 0 && carry === 1; i -= 1) {
    const digit = result[i].charCodeAt(0) - 48 + carry
    if (digit === 10) {
      result[i] = '0'
    } else {
      result[i] = String(digit)
      carry = 0
    }
  }

  return (carry === 1 ? '1' : '') + result.join('')
}

function splitSections(pattern: string): string[] {
  const sections: string[] = []
  let current = ''
  let quoted = false

  for (let i = 0; i < pattern.length; i += 1) {
    const character = pattern.charAt(i)

    if (character === '\\') {
      current += character
      if (i + 1 < pattern.length) {
        current += pattern.charAt(i + 1)
        i += 1
      }
      continue
    }

    if (character === '"') {
      quoted = !quoted
      current += character
      continue
    }

    if (character === ';' && !quoted) {
      sections.push(current)
      current = ''
    } else {
      current += character
    }
  }

  sections.push(current)
  return sections
}

function tokenize(section: string): Token[] {
  const tokens: Token[] = []
  let i = 0

  while (i < section.length) {
    const character = section.charAt(i)

    if (character === '"') {
      let literal = ''
      let j = i + 1

      while (j < section.length && section.charAt(j) !== '"') {
        if (
          section.charAt(j) === '\\' &&
          j + 1 < section.length
        ) {
          literal += section.charAt(j + 1)
          j += 2
        } else {
          literal += section.charAt(j)
          j += 1
        }
      }

      if (literal.length > 0) {
        tokens.push({ kind: 'literal', text: literal })
      }
      i = j < section.length ? j + 1 : j
      continue
    }

    if (character === '\\') {
      if (i + 1 < section.length) {
        tokens.push({
          kind: 'literal',
          text: section.charAt(i + 1),
        })
        i += 2
      } else {
        tokens.push({ kind: 'literal', text: '\\' })
        i += 1
      }
      continue
    }

    if (character === '#' || character === '0') {
      tokens.push({ kind: 'digit', text: character })
      i += 1
      continue
    }

    if (character === '.') {
      tokens.push({ kind: 'decimal', text: '.' })
      i += 1
      continue
    }

    if (character === ',') {
      tokens.push({ kind: 'comma', text: ',' })
      i += 1
      continue
    }

    if (character === '%') {
      tokens.push({ kind: 'percent', text: '%' })
      i += 1
      continue
    }

    if (
      (character === 'E' || character === 'e') &&
      i + 2 < section.length &&
      (section.charAt(i + 1) === '+' ||
        section.charAt(i + 1) === '-')
    ) {
      let end = i + 2
      while (
        end < section.length &&
        (section.charAt(end) === '#' ||
          section.charAt(end) === '0')
      ) {
        end += 1
      }

      if (end > i + 2) {
        tokens.push({
          kind: 'exponent',
          text: section.slice(i, end),
        })
        i = end
        continue
      }
    }

    tokens.push({ kind: 'literal', text: character })
    i += 1
  }

  return tokens
}

function renderAffix(
  tokens: Token[],
  start: number,
  end: number,
  omitCommas: boolean,
): string {
  let result = ''

  for (let i = start; i < end; i += 1) {
    const token = tokens[i]
    if (token.kind === 'literal' || token.kind === 'percent') {
      result += token.text
    } else if (token.kind === 'decimal') {
      result += '.'
    } else if (token.kind === 'comma' && !omitCommas) {
      result += ','
    }
  }

  return result
}

function groupThousands(integer: string): string {
  return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function formatPlainNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return String(value)
  }

  const sign = value < 0 ? '-' : ''
  const text = Math.abs(value).toString()

  if (text.includes('e') || text.includes('E')) {
    return sign + text
  }

  const decimalPoint = text.indexOf('.')
  const integer =
    decimalPoint >= 0 ? text.slice(0, decimalPoint) : text
  const fraction =
    decimalPoint >= 0 ? text.slice(decimalPoint + 1) : ''

  return (
    sign +
    groupThousands(integer) +
    (fraction.length > 0 ? '.' + fraction : '')
  )
}
