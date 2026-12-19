import {
  MailTemplateEngine,
  MailTemplateError,
  MailTemplateOutput,
  MailTemplateRenderOptions,
} from '@nestjs/mail';
import { Injectable } from '@nestjs/common';
import Handlebars from 'handlebars';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const DIRECTORY = join(__dirname, 'templates');

@Injectable()
export class HandlebarsTemplateEngine extends MailTemplateEngine {
  private readonly compiled = new Map<string, HandlebarsTemplateDelegate>();

  async render(
    name: string,
    context: object,
    { locale }: MailTemplateRenderOptions,
  ): Promise<MailTemplateOutput> {
    const template = await this.load(name, locale);
    const layout = await this.load('layout', locale);
    try {
      return layout({
        body: template(context),
        direction: locale === 'ar' ? 'rtl' : 'ltr',
        language: locale ?? 'en',
      });
    } catch (error) {
      throw new MailTemplateError(
        `Template ${name} could not be rendered: ${(error as Error).message}`,
      );
    }
  }

  private async load(
    name: string,
    locale: string | undefined,
  ): Promise<HandlebarsTemplateDelegate> {
    const localized = join(DIRECTORY, `${name}.${locale}.hbs`);
    const file = existsSync(localized)
      ? localized
      : join(DIRECTORY, `${name}.hbs`);

    const cached = this.compiled.get(file);
    if (cached) return cached;

    if (!existsSync(file)) {
      throw new MailTemplateError(`Template ${name} does not exist`);
    }
    const template = Handlebars.compile(await readFile(file, 'utf8'), {
      strict: true,
    });
    this.compiled.set(file, template);
    return template;
  }
}
