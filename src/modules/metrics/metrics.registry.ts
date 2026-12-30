/**
 * MetricsRegistry：进程内指标注册表——流量监控的聚合层。
 *
 * 两种指标类型（Prometheus 语义的最小子集）：
 * - counter：只增不减的累计值（http_requests_total / http_errors_total）——
 *   PromQL 侧用 rate() 算 QPS，本层不重复造窗口
 * - histogram：观测值落入预定义桶（耗时分布），附 sum/count——
 *   P95/P99 由 Prometheus 的 histogram_quantile 计算，本层只存桶计数
 *
 * 标签基数防线：traffic 标签的 path 必须是路由模板（/users/:id）而非真实路径
 * （/users/42）——时间序列数量与路由数成正比，不随请求量爆炸。
 *
 * 渲染：render() 产出 Prometheus 文本暴露格式（text/plain; version=0.0.4），
 * /metrics 端点直接吐给抓取器；标签值做最小转义（\ " \n）。
 *
 * 并发模型：Node 单线程事件循环内同步累加，无需锁；分组 Map 读写 O(1)。
 */
import { Injectable } from "../../libs/nest";

export type Labels = Record<string, string>;

interface CounterSeries {
  labels: Labels;
  value: number;
}

interface HistogramSeries {
  labels: Labels;
  /** 与 BUCKETS 等长：counts[i] = 值 <= BUCKETS[i] 的累计观测数（Prometheus 累计直方图约定） */
  counts: number[];
  sum: number;
  count: number;
}

/** 耗时桶（毫秒）：覆盖 5ms ~ 5s 的 Web 请求典型分布 */
export const DURATION_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

@Injectable()
export class MetricsRegistry {
  /** 按指标名分组：name → (标签序列键 → 系列)。同标签集聚合到同一条时间序列 */
  private counters = new Map<string, Map<string, CounterSeries>>();
  private histograms = new Map<string, Map<string, HistogramSeries>>();

  /** 标签序列键：标签按 key 排序拼接——同标签集无论写入顺序都落到同一条系列 */
  private labelKey(labels: Labels): string {
    return Object.keys(labels)
      .sort()
      .map((k) => `${k}=${labels[k]}`)
      .join(",");
  }

  /** 计数器累加：value 缺省 +1（可为小数，如字节数） */
  increment(name: string, labels: Labels = {}, value = 1): void {
    let group = this.counters.get(name);
    if (!group) {
      group = new Map();
      this.counters.set(name, group);
    }
    const key = this.labelKey(labels);
    const series = group.get(key);
    if (series) {
      series.value += value;
    } else {
      group.set(key, { labels, value });
    }
  }

  /** 直方图观测：值落桶（le 语义是「小于等于」，累计直方图）+ sum/count 累加 */
  observe(name: string, labels: Labels, value: number): void {
    let group = this.histograms.get(name);
    if (!group) {
      group = new Map();
      this.histograms.set(name, group);
    }
    const key = this.labelKey(labels);
    let series = group.get(key);
    if (!series) {
      series = {
        labels,
        counts: new Array(DURATION_BUCKETS.length).fill(0),
        sum: 0,
        count: 0,
      };
      group.set(key, series);
    }
    for (let i = 0; i < DURATION_BUCKETS.length; i++) {
      if (value <= DURATION_BUCKETS[i]) series.counts[i]++;
    }
    series.sum += value;
    series.count++;
  }

  /** 读取（测试断言用）：同标签集计数器的当前值 */
  counterValue(name: string, labels: Labels = {}): number {
    return this.counters.get(name)?.get(this.labelKey(labels))?.value ?? 0;
  }

  /** 读取（测试断言用）：同标签集直方图的聚合概要 */
  histogramSummary(
    name: string,
    labels: Labels = {},
  ): { count: number; sum: number } | undefined {
    const s = this.histograms.get(name)?.get(this.labelKey(labels));
    return s ? { count: s.count, sum: s.sum } : undefined;
  }

  /** Prometheus 文本暴露格式（/metrics 端点的响应体） */
  render(): string {
    const lines: string[] = [];
    // escape：Prometheus 文本格式要求标签值转义 \ " \n
    const esc = (v: string) =>
      v.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");
    const labelStr = (labels: Labels, extra?: [string, string | number]) => {
      const all: [string, string][] = Object.entries(labels);
      if (extra) all.push([extra[0], String(extra[1])]);
      return all.length
        ? `{${all.map(([k, v]) => `${k}="${esc(String(v))}"`).join(",")}}`
        : "";
    };

    for (const name of [...this.counters.keys()].sort()) {
      lines.push(`# TYPE mini_${name} counter`);
      const group = this.counters.get(name)!;
      for (const [, series] of this.sorted(group)) {
        lines.push(`mini_${name}${labelStr(series.labels)} ${series.value}`);
      }
    }

    for (const name of [...this.histograms.keys()].sort()) {
      const base = `mini_${name}`;
      lines.push(`# TYPE ${base} histogram`);
      const group = this.histograms.get(name)!;
      for (const [, series] of this.sorted(group)) {
        DURATION_BUCKETS.forEach((bucket, i) => {
          lines.push(
            `${base}_bucket${labelStr(series.labels, ["le", bucket])} ${series.counts[i]}`,
          );
        });
        lines.push(`${base}_bucket${labelStr(series.labels, ["le", "+Inf"])} ${series.count}`);
        lines.push(`${base}_sum${labelStr(series.labels)} ${series.sum}`);
        lines.push(`${base}_count${labelStr(series.labels)} ${series.count}`);
      }
    }

    return lines.length ? lines.join("\n") + "\n" : "";
  }

  /** 组内按标签键排序：输出顺序确定（diff 友好，测试可断言） */
  private sorted<T extends { labels: Labels }>(
    group: Map<string, T>,
  ): [string, T][] {
    return [...group.entries()].sort(([a], [b]) => a.localeCompare(b));
  }
}
