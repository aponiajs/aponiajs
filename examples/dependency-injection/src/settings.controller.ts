import { Controller, Get, Inject } from "@aponiajs/common";
import { RwCell } from "@aponiajs/lifetimes";
import { SettingsService } from "./settings.service.ts";
import { REQUEST_BUDGET } from "./settings.tokens.ts";

/** Exposes what each provider resolved to, so a test can assert it over HTTP. */
@Controller("settings")
export class SettingsController {
  // The read count is mutable shared state on a singleton controller, so it
  // lives in a borrow-checked cell rather than a plain field.
  #reads = new RwCell({ reads: 0 });

  constructor(
    private readonly settingsService: SettingsService,
    @Inject(REQUEST_BUDGET) private readonly budget: number,
  ) {}

  @Get()
  read(): { application: string; prefix: string } {
    return this.settingsService.describe();
  }

  @Get("greeting")
  readGreeting(): { greeting: string } {
    return { greeting: this.settingsService.greet("catalog") };
  }

  @Get("budget")
  readBudget(): { budget: number } {
    return { budget: this.budget };
  }

  @Get("reads")
  countReads(): { reads: number } {
    return {
      reads: this.#reads.write((state) => {
        state.reads += 1;
        return state.reads;
      }),
    };
  }
}
