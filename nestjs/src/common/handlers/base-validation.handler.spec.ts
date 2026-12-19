import { BaseValidationHandler } from './base-validation.handler';
class ValidationException extends Error {}
class ValidationProbe extends BaseValidationHandler {
  protected createException(message: string): Error {
    return new ValidationException(message);
  }

  required(value: unknown): void {
    this.validateRequired(value, 'field');
  }
  date(value: string): void {
    this.validateDate(value, 'date');
  }
}

describe('BaseValidationHandler', () => {
  it.each([null, undefined, ''])('rejects required value %s', (value) => {
    expect(() => new ValidationProbe().required(value)).toThrow(
      ValidationException,
    );
    expect(() => new ValidationProbe().required(value)).toThrow(
      'field is required',
    );
  });
  it.each([0, false, ' ', [], {}])('accepts present value %j', (value) => {
    expect(() => new ValidationProbe().required(value)).not.toThrow();
  });
  it.each(['2026-01-01', '2026-12-13T00:00:00Z'])(
    'accepts date %s',
    (value) => {
      expect(() => new ValidationProbe().date(value)).not.toThrow();
    },
  );
  it('rejects an invalid date', () => {
    expect(() => new ValidationProbe().date('invalid')).toThrow(
      'Invalid date: invalid',
    );
  });
});
