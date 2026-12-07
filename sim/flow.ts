// Dinic max flow on a small graph with float capacities. Arcs come in pairs: arc e and its reverse e ^ 1.

const EPS = 1e-9;

export class FlowGraph {
  private head: number[] = [];
  private to: number[] = [];
  private next: number[] = [];
  /** Residual capacity per arc. */
  res: number[] = [];
  private level: number[] = [];
  private it: number[] = [];

  addNode(): number {
    this.head.push(-1);
    return this.head.length - 1;
  }

  /** Adds u->v with capacity cap and v->u with capacity capBack (cap for an undirected edge). Returns arc id. */
  addArc(u: number, v: number, cap: number, capBack = 0): number {
    const e = this.to.length;
    this.to.push(v, u);
    this.res.push(cap, capBack);
    this.next.push(this.head[u], this.head[v]);
    this.head[u] = e;
    this.head[v] = e + 1;
    return e;
  }

  /** Flow pushed through a directed arc (reverse capacity was 0). */
  flowOf(e: number): number {
    return this.res[e ^ 1];
  }

  /** Net flow u->v of an undirected arc pair created with cap == capBack. */
  netFlow(e: number): number {
    return (this.res[e ^ 1] - this.res[e]) / 2;
  }

  private bfs(s: number, t: number): boolean {
    const n = this.head.length;
    this.level = new Array(n).fill(-1);
    this.level[s] = 0;
    const q = [s];
    for (let qi = 0; qi < q.length; qi++) {
      const u = q[qi];
      for (let e = this.head[u]; e !== -1; e = this.next[e]) {
        const v = this.to[e];
        if (this.level[v] < 0 && this.res[e] > EPS) {
          this.level[v] = this.level[u] + 1;
          q.push(v);
        }
      }
    }
    return this.level[t] >= 0;
  }

  private dfs(u: number, t: number, f: number): number {
    if (u === t) return f;
    for (; this.it[u] !== -1; this.it[u] = this.next[this.it[u]]) {
      const e = this.it[u];
      const v = this.to[e];
      if (this.res[e] > EPS && this.level[v] === this.level[u] + 1) {
        const d = this.dfs(v, t, Math.min(f, this.res[e]));
        if (d > EPS) {
          this.res[e] -= d;
          this.res[e ^ 1] += d;
          return d;
        }
      }
    }
    return 0;
  }

  /** Augments the current flow to a max flow; returns the added amount. */
  maxFlow(s: number, t: number): number {
    let total = 0;
    while (this.bfs(s, t)) {
      this.it = this.head.slice();
      let f: number;
      while ((f = this.dfs(s, t, Infinity)) > EPS) total += f;
    }
    return total;
  }
}
