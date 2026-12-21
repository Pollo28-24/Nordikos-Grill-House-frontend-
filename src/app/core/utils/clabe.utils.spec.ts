import { formatClabeBlocks, isValidMexicanClabe, stripClabeSpaces } from './clabe.utils';

describe('clabe.utils', () => {
  it('validates a synthetically valid 18-digit Mexican CLABE', () => {
    // CLABE de ejemplo oficial pública (NO pertenece a ningún usuario)
    expect(isValidMexicanClabe('032180000118359719')).toBeTrue();
    expect(isValidMexicanClabe('0321 8000 0118 3597 19')).toBeTrue();
  });

  it('rejects CLABEs with invalid check digit or wrong length', () => {
    expect(isValidMexicanClabe('032180000118359718')).toBeFalse();
    expect(isValidMexicanClabe('0321800001183597')).toBeFalse();
    expect(isValidMexicanClabe('')).toBeFalse();
    expect(isValidMexicanClabe('abcdefghijklmnopqr')).toBeFalse();
  });

  it('strips spaces and non-digits capped at 18 digits', () => {
    expect(stripClabeSpaces('0321 8000-0118 3597 19')).toBe('032180000118359719');
    expect(stripClabeSpaces('032180000118359719999')).toBe('032180000118359719');
  });

  it('formats CLABE into visual blocks of 4 digits', () => {
    expect(formatClabeBlocks('032180000118359719')).toBe('0321 8000 0118 3597 19');
    expect(formatClabeBlocks('03218')).toBe('0321 8');
    expect(formatClabeBlocks('')).toBe('');
  });
});
