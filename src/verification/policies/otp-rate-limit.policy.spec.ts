import { OtpRateLimitPolicy } from './otp-rate-limit.policy';
describe('OtpRateLimitPolicy', () => {
  it.each([
    [0, 3, 'allow'],
    [2, 3, 'allow'],
    [3, 3, 'block'],
    [4, 3, 'block'],
    [4, 5, 'allow'],
    [5, 5, 'block'],
  ])('count %s limit %s is %s', (count, limit, outcome) => {
    expect(
      new OtpRateLimitPolicy().decide(Number(count), Number(limit)),
    ).toEqual({ outcome });
  });
});
