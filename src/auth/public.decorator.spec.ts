import { Public, IS_PUBLIC_KEY } from './public.decorator';
describe('Public', () => {
  it('marks classes and methods', () => {
    @Public()
    class Controller {
      @Public() route(): void {}
    }
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, Controller)).toBe(true);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, Controller.prototype.route)).toBe(
      true,
    );
  });
});
