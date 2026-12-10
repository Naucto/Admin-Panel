import type { DropOff, Point, Series } from '../core/types';
import { combine } from './derived';
import {
  dropOffChart,
  dropOffStagesChart,
  firstActionChart,
  funnelChart,
  ratingTrendChart,
  retentionChart,
  scoreDistributionChart,
  trendChart,
} from './options';
import { type ChartInk, SERIES_COLOURS } from './palette';
import { shapeOf, total } from './series-data';

const INK: ChartInk = {
  ink: '#eee',
  ink2: '#aaa',
  ink3: '#888',
  line: '#333',
  lineSoft: '#222',
  panel: '#111',
  raised: '#1a1a1a',
  page: '#000',
};

const point = (day: number, value: number | null, status: Point['status'] = 'final'): Point => ({
  periodStart: `2026-10-${String(day).padStart(2, '0')}`,
  value,
  status,
  samplerCoverage: null,
  ingestErrorRate: null,
});

const series = (metric: string, values: (number | null)[], status?: Point['status']): Series => ({
  metric,
  dimension: '',
  grain: 'DAY',
  definitionVersion: 1,
  points: values.map((value, index) => point(index + 1, value, status)),
});

describe('shapeOf', () => {
  it('tells nothing counted from a counted zero', () => {
    expect(shapeOf([series('plays', [null, null])])).toBe('empty');
    expect(shapeOf([series('plays', [0, 0, null])])).toBe('zero');
  });

  it('calls three periods with data sparse, and more a trend', () => {
    expect(shapeOf([series('plays', [0, 4, 0, 2, 0, 1])])).toBe('sparse');
    expect(shapeOf([series('plays', [1, 4, 3, 2, 0, 1])])).toBe('full');
  });

  it('counts periods across series, so two sparse lines on different days add up', () => {
    expect(shapeOf([series('a', [1, 0, 0, 0]), series('b', [0, 1, 1, 1])])).toBe('full');
  });

  it('ignores unavailable periods', () => {
    expect(shapeOf([series('plays', [5, 5, 5, 5], 'unavailable')])).toBe('empty');
  });
});

describe('total', () => {
  it('adds the valued periods only', () => {
    expect(total(series('plays', [1, null, 2]))).toBe(3);
  });
});

describe('combine', () => {
  it('computes period by period, and leaves a period without a denominator empty', () => {
    const rate = combine(
      'bounce_rate',
      series('sessions_bounced', [1, 2, null]),
      series('sessions', [4, 0, 5]),
      (top, bottom) => (top / bottom) * 100,
    );

    expect(rate.metric).toBe('bounce_rate');
    expect(rate.points.map((one) => one.value)).toEqual([25, null, null]);
  });

  it('keeps the least settled status of the two', () => {
    const numerator = series('a', [1]);
    const denominator = series('b', [2], 'provisional');

    expect(combine('c', numerator, denominator, (a, b) => a / b).points[0]?.status).toBe(
      'provisional',
    );
  });
});

describe('trendChart', () => {
  type Built = { series: { type: string; label?: { show: boolean } }[] };

  it('draws lines for a trend, and labelled bars when only a few periods have data', () => {
    const full = trendChart([{ series: series('plays', [1, 2, 3, 4, 5]) }], 'DAY', INK) as Built;
    const sparse = trendChart([{ series: series('plays', [0, 0, 7, 0]) }], 'DAY', INK) as Built;

    expect(full.series[0]?.type).toBe('line');
    expect(sparse.series[0]?.type).toBe('bar');
    expect(sparse.series[0]?.label?.show).toBe(true);
  });

  it('puts a metric in other units on a second axis', () => {
    const option = trendChart(
      [
        { series: series('plays', [1, 2, 3, 4]) },
        { series: series('playtime_ms', [1, 2, 3, 4]), rightAxis: true },
      ],
      'DAY',
      INK,
    ) as { yAxis: unknown[] };

    expect(option.yAxis).toHaveLength(2);
  });
});

describe('funnelChart', () => {
  it('orders the steps top-down and survives an empty first step', () => {
    const option = funnelChart(
      {
        from: '2026-10-01',
        to: '2026-10-08',
        population: '',
        steps: [
          { step: 'visited', count: 0 },
          { step: 'played', count: 0 },
        ],
      },
      INK,
    ) as { yAxis: { data: string[] } };

    expect(option.yAxis.data).toEqual(['Played a game', 'Visited']);
  });
});

describe('firstActionChart', () => {
  it('names each span of time and leaves out a kind that nobody did first', () => {
    const option = firstActionChart(
      {
        from: '2026-10-01',
        to: '2026-10-08',
        population: '',
        arrived: 9,
        acted: 4,
        medianSeconds: 40,
        bucketEdges: [10, 60, 3600],
        kinds: [
          { kind: 'PLAY', visitors: 3, medianSeconds: 30, firstByBucket: [1, 2, 0, 0] },
          { kind: 'SIGNUP', visitors: 2, medianSeconds: 90, firstByBucket: [0, 0, 1, 0] },
          { kind: 'LIKE', visitors: 1, medianSeconds: 500, firstByBucket: [0, 0, 0, 0] },
        ],
      },
      INK,
    ) as { xAxis: { data: string[] }; series: { name: string; data: number[] }[] };

    expect(option.xAxis.data).toEqual(['<10 s', '<1 min', '<1 h', 'later']);
    expect(option.series.map((series) => series.name)).toEqual(['Played a game', 'Signed up']);
    expect(option.series[0]?.data).toEqual([1, 2, 0, 0]);
  });
});

describe('drop-off charts', () => {
  const stage = (
    name: DropOff['stages'][number]['stage'],
    arrived: number,
    left: number,
    leftByBucket: number[],
  ): DropOff['stages'][number] => ({ stage: name, arrived, left, medianSeconds: 30, leftByBucket });
  const value: DropOff = {
    from: '2026-10-01',
    to: '2026-10-08',
    population: '',
    inactiveDays: 7,
    arrived: 10,
    left: 5,
    leftAfterOneVisit: 4,
    medianSeconds: 30,
    bucketEdges: [60, 86_400, 604_800],
    stages: [
      stage('ONE_PAGE', 4, 4, [4, 0, 0, 0]),
      stage('PLAYED', 6, 1, [0, 0, 1, 0]),
      stage('CREATED', 0, 0, [0, 0, 0, 0]),
    ],
    lastPages: [],
  };

  it('counts a week in days and leaves out a stage nobody left at', () => {
    const option = dropOffChart(value, INK) as {
      xAxis: { data: string[] };
      series: { name: string }[];
    };

    expect(option.xAxis.data).toEqual(['<1 min', '<24 h', '<7 d', 'later']);
    expect(option.series.map((series) => series.name)).toEqual(['Saw one page', 'Played a game']);
  });

  it('splits each stage between those gone and those still around, the first stage on top', () => {
    const option = dropOffStagesChart(value, INK) as {
      yAxis: { data: string[] };
      series: { data: number[] }[];
    };

    expect(option.yAxis.data).toEqual(['Created a project', 'Played a game', 'Saw one page']);
    expect(option.series.map((series) => series.data)).toEqual([
      [0, 1, 4],
      [0, 5, 0],
    ]);
  });
});

describe('retentionChart', () => {
  it('leaves out empty cohorts and marks return days not final yet', () => {
    const option = retentionChart(
      {
        kind: 'VISITOR',
        version: 1,
        cohorts: [
          { cohortDay: '2026-10-01', size: 0, offsets: [] },
          {
            cohortDay: '2026-10-02',
            size: 10,
            offsets: [
              { offsetDays: 1, retained: 3, rate: 0.3, mature: true },
              { offsetDays: 7, retained: null, rate: null, mature: false },
            ],
          },
        ],
      },
      INK,
    ) as { yAxis: { data: string[] }; series: { data: { value: unknown[] }[] }[] };

    expect(option.yAxis.data).toHaveLength(1);
    expect(option.series[0]?.data.map((cell) => cell.value[2])).toEqual([30, '-', '-']);
  });
});

describe('scoreDistributionChart', () => {
  type Built = {
    xAxis: { data: string[] };
    series: { data: { value: number; itemStyle: { color: string } }[] }[];
  };

  it('draws a bar for every score, low ones in the warning ink and high ones in gold', () => {
    const option = scoreDistributionChart([1, 0, 2, 3, 4, 5, 6, 7, 8], INK) as Built;
    const bars = option.series[0]?.data ?? [];

    expect(option.xAxis.data).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
    expect(bars.map((bar) => bar.value)).toEqual([1, 0, 2, 3, 4, 5, 6, 7, 8, 0]);
    expect(bars.slice(0, 4).every((bar) => bar.itemStyle.color === SERIES_COLOURS[4])).toBe(true);
    expect(bars.slice(4, 7).every((bar) => bar.itemStyle.color === INK.ink3)).toBe(true);
    expect(bars.slice(7).every((bar) => bar.itemStyle.color === SERIES_COLOURS[0])).toBe(true);
  });
});

describe('ratingTrendChart', () => {
  it('rounds each average and leaves a period without ratings empty', () => {
    const option = ratingTrendChart(
      [
        { start: '2026-10-05', count: 3, average: 7.36 },
        { start: '2026-10-06', count: 0, average: null },
      ],
      'DAY',
      INK,
    ) as { xAxis: { data: string[] }; series: { name: string; data: (number | null)[] }[] };

    expect(option.xAxis.data).toEqual(['5 Oct', '6 Oct']);
    expect(option.series.find((one) => one.name === 'Average')?.data).toEqual([7.4, null]);
    expect(option.series.find((one) => one.name === 'Ratings')?.data).toEqual([3, 0]);
  });
});
