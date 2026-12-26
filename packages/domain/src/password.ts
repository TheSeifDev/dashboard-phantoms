export function validNewPassword(password: unknown, confirmation: unknown): password is string {
  return typeof password === 'string' && password === confirmation && password.length >= 12
    && new TextEncoder().encode(password).byteLength <= 72 && /[A-Za-z]/.test(password) && /[0-9]/.test(password);
}
