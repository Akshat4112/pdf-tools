import { toolError } from '../../registry'

/** These are PDF reader permissions, not guarantees against an uncooperative reader. */
export interface PdfReaderPermissions {
  print: 'none' | 'low' | 'full'
  modify: 'none' | 'assembly' | 'form' | 'annotate' | 'all'
  extract: boolean
}

export interface PdfProtectionSettings {
  openPassword: string
  ownerPassword: string
  permissions: PdfReaderPermissions
}

export type ProtectionRequest = PdfProtectionSettings & { input: Uint8Array<ArrayBuffer> }
export type ProtectionErrorKey = 'unsupported' | 'invalid' | 'encrypted' | 'signed' | 'oversize' | 'engine' | 'timeout'
export type ProtectionReply = { output: Uint8Array<ArrayBuffer> } | { error: ProtectionErrorKey }

function validatePassword(password: string): void {
  // PDF R6 passwords are limited to 127 bytes. Refuse rather than silently
  // truncate or replace invalid Unicode before it crosses the WASM boundary.
  let utf8Bytes = 0
  if (typeof password === 'string' && password.length <= 127 && !password.includes('\0') && !/[\uD800-\uDFFF]/u.test(password)) {
    for (const char of password) {
      const codePoint = char.codePointAt(0)!
      utf8Bytes += codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4
    }
  }
  if (utf8Bytes === 0 || utf8Bytes > 127) {
    throw toolError('E-CONFIG-01', 'Enter nonempty, valid Unicode passwords of at most 127 UTF-8 bytes, without null characters.', 'fix-field')
  }
}

export function validateProtectionSettings(settings: PdfProtectionSettings): void {
  validatePassword(settings.openPassword)
  validatePassword(settings.ownerPassword)
  // Separating the credentials keeps a recipient's open password from also
  // automatically granting owner permissions. Require a stronger choice in UI.
  if (settings.openPassword.normalize('NFKC') === settings.ownerPassword.normalize('NFKC')) {
    throw toolError('E-CONFIG-01', 'Choose different open and owner passwords.', 'fix-field')
  }
  const p = settings.permissions
  if (!p || !['none', 'low', 'full'].includes(p.print) ||
      !['none', 'assembly', 'form', 'annotate', 'all'].includes(p.modify) ||
      typeof p.extract !== 'boolean') {
    throw toolError('E-CONFIG-01', 'Choose supported print, edit, and extraction permissions.', 'fix-field')
  }
}

/** Fixed operation, filenames and options; password values cannot become argv flags or @files. */
export function encryptionArgs(settings: PdfProtectionSettings): string[] {
  return [
    '--suppress-recovery', '/source.pdf', '--encrypt',
    `--user-password=${settings.openPassword}`, `--owner-password=${settings.ownerPassword}`, '--bits=256',
    `--print=${settings.permissions.print}`, `--modify=${settings.permissions.modify}`,
    `--extract=${settings.permissions.extract ? 'y' : 'n'}`,
    '--', '/protected.pdf',
  ]
}

export function protectionError(error: ProtectionErrorKey): Error {
  switch (error) {
    case 'unsupported': return toolError('E-SYS-01', 'Local PDF encryption requires a browser with WebAssembly and secure randomness.', 'suggest-browser')
    case 'invalid': return toolError('E-INPUT-03', 'This file could not be verified as a readable, unsigned PDF.', 'retry-file')
    case 'encrypted': return toolError('E-INPUT-02', 'This PDF is already encrypted. Start with an unencrypted copy.', 'explain-encryption')
    case 'signed': return toolError('E-CONFIG-01', 'Choose an unsigned PDF. Rewriting can invalidate existing digital signatures.', 'retry-file')
    case 'oversize': return toolError('E-INPUT-04', 'The document or protected output exceeds the current limits.', 'show-limits')
    case 'timeout': return toolError('E-PROC-02', 'The encryption job timed out. Try a smaller document.', 'reduce-scope')
    default: return toolError('E-PROC-01', 'This PDF could not be encrypted safely.', 'retry-job')
  }
}
