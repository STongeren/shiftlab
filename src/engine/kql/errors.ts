// Errors in the style of the Sentinel query editor: a code, a message, a position.
// Never a stack trace.
export type KqlErrorKind = 'syntax' | 'semantic' | 'runtime'

export class KqlError extends Error {
  readonly kind: KqlErrorKind
  readonly code: string
  readonly line: number
  readonly column: number

  constructor(kind: KqlErrorKind, code: string, message: string, line = 1, column = 1) {
    super(message)
    this.name = 'KqlError'
    this.kind = kind
    this.code = code
    this.line = line
    this.column = column
  }
}

export function syntaxError(
  tokenText: string,
  line: number,
  column: number,
  expected?: string,
): KqlError {
  const shown = tokenText === '' ? '<EOF>' : tokenText
  const tail = expected ? ` Expected: ${expected}.` : ''
  return new KqlError(
    'syntax',
    'SYN0002',
    `Query could not be parsed at '${shown}' on line [${line},${column}].${tail} Token: ${shown} Line: ${line} Position: ${column}`,
    line,
    column,
  )
}

export function unresolvedColumn(
  operator: string,
  name: string,
  line: number,
  column: number,
): KqlError {
  return new KqlError(
    'semantic',
    'SEM0100',
    `'${operator}' operator: Failed to resolve scalar expression named '${name}'`,
    line,
    column,
  )
}

export function unresolvedTable(name: string, line: number, column: number): KqlError {
  return new KqlError(
    'semantic',
    'SEM0100',
    `'${name}': Failed to resolve table or column expression named '${name}'`,
    line,
    column,
  )
}

export function typeMismatch(op: string, expected: string, line: number, column: number): KqlError {
  return new KqlError(
    'semantic',
    'SEM0025',
    `Relop semantic error: SEM0025: One of the values provided to the '${op}' operator does not match the expected type '${expected}'`,
    line,
    column,
  )
}

export function semantic(
  message: string,
  line: number,
  column: number,
  code = 'SEM0001',
): KqlError {
  return new KqlError('semantic', code, message, line, column)
}
