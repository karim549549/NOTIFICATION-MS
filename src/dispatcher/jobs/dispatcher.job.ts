import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { DispatcherService } from '../dispatcher.service';

@Injectable()
export class DispatcherJob implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(DispatcherJob.name);
  private readonly settings: AppConfig['dispatcher'];
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly rounds = new Set<Promise<void>>();
  private stopped = false;

  constructor(
    config: ConfigService,
    private readonly dispatcherService: DispatcherService,
  ) {
    this.settings = config.getOrThrow<AppConfig['dispatcher']>('dispatcher');
  }

  onApplicationBootstrap(): void {
    if (!this.settings.enabled) return;

    for (let poller = 0; poller < this.settings.concurrency; poller++) {
      this.schedule(0);
    }
    this.logger.log(
      `Started ${this.settings.concurrency} dispatcher pollers, batch ${this.settings.batchSize}`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers.clear();
    await Promise.all(this.rounds);
  }

  private schedule(delayMs: number): void {
    if (this.stopped) return;

    const timer = setTimeout(() => {
      this.timers.delete(timer);
      const round = this.runRound().then((nextDelayMs) =>
        this.schedule(nextDelayMs),
      );
      this.rounds.add(round);
      void round.finally(() => this.rounds.delete(round));
    }, delayMs);
    this.timers.add(timer);
  }

  private async runRound(): Promise<number> {
    try {
      const dequeued = await this.dispatcherService.processBatch();
      return dequeued === 0 ? this.settings.pollIntervalMs : 0;
    } catch (error) {
      this.logger.error('Dispatcher round failed', error);
      return this.settings.pollIntervalMs;
    }
  }
}
