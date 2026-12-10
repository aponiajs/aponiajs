import { Injectable } from "@aponiajs/common";
import { RwCell } from "@aponiajs/lifetimes";

/** A service holding state, so the singleton's counter grows across requests. */
@Injectable()
export class AppService {
  // The served count is mutable shared state on a singleton service, so it
  // lives in a borrow-checked cell rather than a plain field.
  #served = new RwCell({ served: 0 });

  greet(): { readonly greeting: string; readonly served: number } {
    const served = this.#served.write((state) => {
      state.served += 1;
      return state.served;
    });
    return { greeting: "Hello, AponiaJS!", served };
  }
}
