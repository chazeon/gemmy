import { DirtyIds } from "./dirty-ids";
import { type SiteKey } from "./interval-mirror";
import { type SiteBringers } from "./run-types";

type RuleKind = "bonds" | "polyhedra";
type Owners = Record<RuleKind, Map<number, number>>;

export class BringerTable {
  private readonly sites = new Map<SiteKey, Owners>();
  readonly changed = new DirtyIds();

  replace(
    kind: RuleKind,
    rule: number,
    { before, after }: { before: readonly SiteKey[]; after: readonly SiteKey[] },
  ): void {
    if (before.length === after.length && before.every((site, i) => site === after[i])) return;
    for (const site of before) this.step(site, kind, { rule, amount: -1 });
    for (const site of after) this.step(site, kind, { rule, amount: 1 });
  }

  step(site: SiteKey, kind: RuleKind, { rule, amount }: { rule: number; amount: 1 | -1 }): void {
    let owners = this.sites.get(site);
    if (owners === undefined) {
      owners = { bonds: new Map(), polyhedra: new Map() };
      this.sites.set(site, owners);
    }
    const byRule = owners[kind];
    const before = byRule.get(rule) ?? 0;
    const after = before + amount;
    if (after === 0) byRule.delete(rule);
    else byRule.set(rule, after);
    if (owners.bonds.size + owners.polyhedra.size === 0) this.sites.delete(site);
    if ((before === 0) !== (after === 0)) this.changed.add(site);
  }

  of(site: SiteKey, shell: boolean, rules: { bonds: number; polyhedra: number }): SiteBringers | undefined {
    const owners = this.sites.get(site);
    if (owners === undefined && !shell) return undefined;
    // Rule-list order is stable across worker-local owner ids and batch order.
    const active = (kind: RuleKind) => {
      const result: number[] = [];
      if (owners !== undefined) {
        for (let rule = 0; rule < rules[kind]; rule++) if (owners[kind].has(rule)) result.push(rule);
      }
      return result;
    };
    return { bonds: active("bonds"), polyhedra: active("polyhedra"), shell };
  }
}
