import type { EChartsCoreOption } from 'echarts/core';

import { periodLabel } from '../core/dates';
import { instantLabel } from '../core/instants';
import {
  DROP_OFF_STAGE_LABELS,
  FIRST_ACTION_LABELS,
  formatCount,
  formatDuration,
  formatMetric,
  metricLabel,
} from '../core/metric-catalog';
import { type ScoreTone, scoreTone } from '../core/support-format';
import type {
  DropOff,
  DropOffStage,
  FirstAction,
  FirstActionKind,
  Funnel,
  Grain,
  Marker,
  PresenceSample,
  RatingBucket,
  Retention,
  Series,
} from '../core/types';
import {
  ACTIVITY_COLOURS,
  CHART_FONT_MONO,
  type ChartInk,
  readInk,
  SERIES_COLOURS,
} from './palette';
import { escape } from './html';
import { groupMarkers, markerLineOption } from './markers';
import { firstProvisional, shapeOf } from './series-data';

export interface TrendLine {
  series: Series;
  /** Shown in the legend; the metric's own label when absent. */
  name?: string;
  kind?: 'line' | 'bar';
  /** Lines sharing a stack add up. */
  stack?: string;
  area?: boolean;
  colour?: string;
  /** The right-hand axis, for a metric in other units than the rest. */
  rightAxis?: boolean;
}

/** Most periods a line can show its points at before they turn into noise. */
const SYMBOL_LIMIT = 31;

interface TooltipParam {
  seriesIndex: number;
  seriesName: string;
  value: number | null;
  color: string;
  dataIndex: number;
  axisValueLabel?: string;
}

const STATUS_NOTE: Record<string, string> = {
  provisional: ' <span style="opacity:.6">· still counting</span>',
  unavailable: ' <span style="opacity:.6">· unavailable</span>',
};

/**
 * A trend over periods. Three or fewer periods with data draw as labelled bars, since a line
 * through two points claims a trend nobody can see yet; days still being counted are shaded.
 */
export function trendChart(
  given: TrendLine[],
  grain: Grain,
  ink: ChartInk = readInk(),
): EChartsCoreOption {
  const sparse = shapeOf(given.map((line) => line.series)) === 'sparse';
  // Three periods with data spread over thirty would be slivers at one edge: only those periods
  // are drawn, side by side, and the chart says so.
  const kept = (given[0]?.series.points ?? [])
    .map((_, index) => index)
    .filter(
      (index) => !sparse || given.some((line) => (line.series.points[index]?.value ?? 0) !== 0),
    );
  const lines = given.map((line) => ({
    ...line,
    series: { ...line.series, points: kept.map((index) => line.series.points[index]!) },
  }));
  const points = lines[0]?.series.points ?? [];
  const categories = points.map((point) => periodLabel(point.periodStart, grain));
  const provisionalFrom = firstProvisional(points);
  const usesRight = lines.some((line) => line.rightAxis);
  const leftMetric = lines.find((line) => !line.rightAxis)?.series.metric ?? '';
  const rightMetric = lines.find((line) => line.rightAxis)?.series.metric ?? '';
  const valueAxis = (metric: string, right: boolean): object => ({
    type: 'value',
    position: right ? 'right' : 'left',
    minInterval: 1,
    splitLine: right ? { show: false } : undefined,
    axisLabel: { formatter: (value: number) => formatMetric(metric, value, true) },
  });

  return {
    grid: {
      left: 8,
      right: 8,
      top: lines.length > 1 || sparse ? 36 : 16,
      bottom: 4,
      containLabel: true,
    },
    legend: lines.length > 1 ? { top: 0, left: 0 } : undefined,
    title: sparse
      ? {
          text: 'ONLY PERIODS WITH DATA',
          right: 0,
          top: 2,
          textStyle: {
            fontFamily: CHART_FONT_MONO,
            fontSize: 9,
            fontWeight: 'normal',
            color: ink.ink3,
          },
        }
      : undefined,
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: sparse ? 'shadow' : 'line' },
      formatter: (params: TooltipParam[]) => {
        const rows = params.map((param) => {
          const line = lines[param.seriesIndex];
          const point = line?.series.points[param.dataIndex];
          const value = formatMetric(line?.series.metric ?? '', param.value ?? null);
          return (
            `<div style="display:flex;gap:10px;justify-content:space-between;align-items:center">` +
            `<span><span style="display:inline-block;width:8px;height:8px;background:${param.color};margin-right:6px"></span>` +
            `${escape(param.seriesName)}</span><b>${value}</b></div>` +
            (point ? (STATUS_NOTE[point.status] ?? '') : '')
          );
        });
        return `<div style="opacity:.7;margin-bottom:4px">${escape(params[0]?.axisValueLabel ?? '')}</div>${rows.join('')}`;
      },
    },
    xAxis: {
      type: 'category',
      data: categories,
      boundaryGap: sparse || lines.some((l) => l.kind === 'bar'),
    },
    yAxis: usesRight
      ? [valueAxis(leftMetric, false), valueAxis(rightMetric, true)]
      : valueAxis(leftMetric, false),
    series: lines.map((line, index) => {
      const kind = sparse ? 'bar' : (line.kind ?? 'line');
      const colour = line.colour ?? SERIES_COLOURS[index % SERIES_COLOURS.length];
      return {
        name: line.name ?? metricLabel(line.series.metric),
        type: kind,
        stack: line.stack,
        yAxisIndex: line.rightAxis ? 1 : 0,
        data: line.series.points.map((point) => point.value),
        itemStyle: {
          color: colour,
          borderRadius: kind === 'bar' && !line.stack ? [2, 2, 0, 0] : 0,
        },
        barMaxWidth: sparse ? 36 : 22,
        label:
          sparse && !line.stack
            ? {
                show: true,
                position: 'top',
                fontFamily: CHART_FONT_MONO,
                fontSize: 10,
                color: colour,
                formatter: ({ value }: { value: number | null }) =>
                  value ? formatMetric(line.series.metric, value, true) : '',
              }
            : undefined,
        lineStyle: kind === 'line' ? { width: 2 } : undefined,
        smooth: false,
        step: false,
        showSymbol: points.length <= SYMBOL_LIMIT,
        symbol: 'rect',
        symbolSize: 5,
        connectNulls: false,
        areaStyle: line.area ? { opacity: 0.12 } : undefined,
        emphasis: { focus: 'series' },
        markArea:
          index === 0 && provisionalFrom >= 0 && !sparse
            ? {
                silent: true,
                itemStyle: { color: 'rgba(255, 209, 0, 0.05)' },
                label: {
                  show: true,
                  position: 'insideTopRight',
                  formatter: 'COUNTING',
                  fontFamily: CHART_FONT_MONO,
                  fontSize: 9,
                  color: ink.ink3,
                },
                data: [[{ xAxis: categories[provisionalFrom] }, { xAxis: categories.at(-1) }]],
              }
            : undefined,
      };
    }),
  };
}

export interface BarItem {
  label: string;
  value: number;
}

/** Ranked horizontal bars, labelled with their value and their share of the whole. */
export function rankedBars(
  items: BarItem[],
  metric: string,
  colour: string = SERIES_COLOURS[1],
): EChartsCoreOption {
  const sum = items.reduce((total, item) => total + item.value, 0);
  const ordered = [...items].sort((a, b) => b.value - a.value).reverse();
  return {
    grid: { left: 8, right: 56, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'item',
      formatter: ({ name, value }: { name: string; value: number }) =>
        `${escape(name)}<br><b>${formatMetric(metric, value)}</b> · ${sum ? Math.round((value / sum) * 100) : 0}%`,
    },
    xAxis: { type: 'value', show: false },
    yAxis: {
      type: 'category',
      data: ordered.map((item) => item.label),
      axisLine: { show: false },
      axisLabel: { width: 120, overflow: 'truncate' },
    },
    series: [
      {
        type: 'bar',
        data: ordered.map((item) => item.value),
        barMaxWidth: 16,
        itemStyle: { color: colour, borderRadius: [0, 2, 2, 0] },
        showBackground: true,
        backgroundStyle: { color: 'rgba(128, 128, 128, 0.08)' },
        label: {
          show: true,
          position: 'right',
          fontFamily: CHART_FONT_MONO,
          fontSize: 10,
          color: colour,
          formatter: ({ value }: { value: number }) =>
            `${formatMetric(metric, value, true)}  ${sum ? Math.round((value / sum) * 100) : 0}%`,
        },
      },
    ],
  };
}

export function donutChart(items: BarItem[], metric: string): EChartsCoreOption {
  return {
    tooltip: {
      trigger: 'item',
      formatter: ({ name, value, percent }: { name: string; value: number; percent: number }) =>
        `${escape(name)}<br><b>${formatMetric(metric, value)}</b> · ${percent}%`,
    },
    legend: { bottom: 0, left: 'center' },
    series: [
      {
        type: 'pie',
        radius: ['52%', '74%'],
        center: ['50%', '44%'],
        padAngle: 2,
        itemStyle: { borderRadius: 2 },
        label: { show: false },
        data: items.map((item) => ({ name: item.label, value: item.value })),
      },
    ],
  };
}

const STEP_LABELS: Record<string, string> = {
  visited: 'Visited',
  played: 'Played a game',
  signedUp: 'Signed up',
  createdProject: 'Created a project',
  published: 'Published a game',
};

/** Each step as a bar, with its share of the first step and of the step before it. */
export function funnelChart(funnel: Funnel, ink: ChartInk = readInk()): EChartsCoreOption {
  const top = funnel.steps[0]?.count ?? 0;
  const steps = funnel.steps.map((step, index) => {
    const before = index === 0 ? step.count : (funnel.steps[index - 1]?.count ?? 0);
    return {
      label: STEP_LABELS[step.step] ?? step.step,
      count: step.count,
      ofTop: top ? Math.round((step.count / top) * 1000) / 10 : 0,
      ofBefore: before ? Math.round((step.count / before) * 1000) / 10 : 0,
    };
  });
  return {
    grid: { left: 8, right: 120, top: 4, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'item',
      formatter: ({ dataIndex }: { dataIndex: number }) => {
        const step = steps[steps.length - 1 - dataIndex];
        return step
          ? `${escape(step.label)}<br><b>${formatCount(step.count)}</b><br>${step.ofTop}% of visitors · ${step.ofBefore}% of the step before`
          : '';
      },
    },
    xAxis: { type: 'value', show: false, max: top || 1 },
    yAxis: {
      type: 'category',
      data: [...steps].reverse().map((step) => step.label),
      axisLine: { show: false },
    },
    series: [
      {
        type: 'bar',
        barMaxWidth: 22,
        data: [...steps].reverse().map((step, index) => ({
          value: step.count,
          itemStyle: {
            color: SERIES_COLOURS[(steps.length - 1 - index) % SERIES_COLOURS.length],
            borderRadius: [0, 2, 2, 0],
          },
        })),
        showBackground: true,
        backgroundStyle: { color: 'rgba(128, 128, 128, 0.08)' },
        label: {
          show: true,
          position: 'right',
          fontFamily: CHART_FONT_MONO,
          fontSize: 10,
          color: ink.ink2,
          formatter: ({ dataIndex }: { dataIndex: number }) => {
            const step = steps[steps.length - 1 - dataIndex];
            return step ? `${formatCount(step.count)}  ${step.ofTop}%` : '';
          },
        },
      },
    ],
  };
}

const FIRST_ACTION_COLOURS: Record<FirstActionKind, string> = {
  PLAY: SERIES_COLOURS[3],
  SIGNUP: SERIES_COLOURS[0],
  PROJECT_CREATED: SERIES_COLOURS[1],
  COMMENT: SERIES_COLOURS[5],
  LIKE: SERIES_COLOURS[2],
};

interface SpanRow {
  name: string;
  colour: string;
  /** One count per span: one more than there are edges. */
  counts: number[];
}

/** A span's end as an axis reads it: 45 s, 15 min, 24 h, then whole days. */
const spanEnd = (seconds: number): string =>
  seconds >= 172_800 ? `${formatCount(seconds / 86_400)} d` : formatDuration(seconds);

/**
 * Counts over spans of time that grow from seconds to days, as bars stacked by row. A row that
 * counted nothing is left out, and each bar is topped with its total.
 */
function stackedSpans(
  edges: number[],
  given: SpanRow[],
  whole: { count: number; noun: string },
  ink: ChartInk,
): EChartsCoreOption {
  const spans = [...edges, null].map((end, index) => {
    const start = edges[index - 1];
    if (end === null) {
      return { axis: 'later', full: `${spanEnd(start ?? 0)} or more` };
    }
    return {
      axis: `<${spanEnd(end)}`,
      full: start === undefined ? `Under ${spanEnd(end)}` : `${spanEnd(start)} to ${spanEnd(end)}`,
    };
  });
  const rows = given.filter((row) => row.counts.some((count) => count > 0));
  const sumAt = (index: number): number =>
    rows.reduce((total, row) => total + (row.counts[index] ?? 0), 0);
  return {
    grid: { left: 8, right: 8, top: 36, bottom: 4, containLabel: true },
    legend: { top: 0, left: 0 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: TooltipParam[]) => {
        const index = params[0]?.dataIndex ?? 0;
        const lines = params
          .filter((param) => param.value)
          .map(
            (param) =>
              `<div style="display:flex;gap:10px;justify-content:space-between;align-items:center">` +
              `<span><span style="display:inline-block;width:8px;height:8px;background:${param.color};margin-right:6px"></span>` +
              `${escape(param.seriesName)}</span><b>${formatCount(param.value ?? 0)}</b></div>`,
          );
        const share = whole.count ? Math.round((sumAt(index) / whole.count) * 100) : 0;
        return (
          `<div style="opacity:.7;margin-bottom:4px">${escape(spans[index]?.full ?? '')}</div>` +
          `${lines.join('')}<div style="opacity:.7;margin-top:4px">${share}% of ${whole.noun}</div>`
        );
      },
    },
    xAxis: { type: 'category', data: spans.map((span) => span.axis) },
    yAxis: { type: 'value', minInterval: 1 },
    series: rows.map((row, index) => ({
      name: row.name,
      type: 'bar',
      stack: 'spans',
      barMaxWidth: 44,
      data: row.counts,
      itemStyle: { color: row.colour },
      emphasis: { focus: 'series' },
      label:
        index === rows.length - 1
          ? {
              show: true,
              position: 'top',
              fontFamily: CHART_FONT_MONO,
              fontSize: 10,
              color: ink.ink2,
              formatter: ({ dataIndex }: { dataIndex: number }) =>
                sumAt(dataIndex) ? formatCount(sumAt(dataIndex), true) : '',
            }
          : undefined,
    })),
  };
}

/** How long after their first visit browsers did their first action, by what that action was. */
export function firstActionChart(value: FirstAction, ink: ChartInk = readInk()): EChartsCoreOption {
  return stackedSpans(
    value.bucketEdges,
    value.kinds.map((kind) => ({
      name: FIRST_ACTION_LABELS[kind.kind],
      colour: FIRST_ACTION_COLOURS[kind.kind],
      counts: kind.firstByBucket,
    })),
    { count: value.acted, noun: 'first actions' },
    ink,
  );
}

const DROP_OFF_STAGE_COLOURS: Record<DropOffStage, string> = {
  ONE_PAGE: SERIES_COLOURS[2],
  BROWSED: SERIES_COLOURS[4],
  PLAYED: SERIES_COLOURS[3],
  SIGNED_UP: SERIES_COLOURS[0],
  CREATED: SERIES_COLOURS[1],
  PUBLISHED: SERIES_COLOURS[6],
};

/** How long the browsers that left were around, by the furthest each had got. */
export function dropOffChart(value: DropOff, ink: ChartInk = readInk()): EChartsCoreOption {
  return stackedSpans(
    value.bucketEdges,
    value.stages.map((stage) => ({
      name: DROP_OFF_STAGE_LABELS[stage.stage],
      colour: DROP_OFF_STAGE_COLOURS[stage.stage],
      counts: stage.leftByBucket,
    })),
    { count: value.left, noun: 'those who left' },
    ink,
  );
}

/**
 * Each stage as one bar split between the browsers that left there and those still around,
 * labelled with the share that left. A stage nobody stopped at keeps its row, empty.
 */
export function dropOffStagesChart(value: DropOff, ink: ChartInk = readInk()): EChartsCoreOption {
  const stages = [...value.stages].reverse();
  const rate = (stage: DropOff['stages'][number]): string =>
    stage.arrived ? `${Math.round((stage.left / stage.arrived) * 100)}%` : '';
  const bar = (name: string, colour: string, data: number[]): object => ({
    name,
    type: 'bar',
    stack: 'stage',
    barMaxWidth: 22,
    data,
    itemStyle: { color: colour },
  });
  return {
    grid: { left: 8, right: 96, top: 36, bottom: 4, containLabel: true },
    legend: { top: 0, left: 0 },
    tooltip: {
      trigger: 'axis',
      axisPointer: { type: 'shadow' },
      formatter: (params: TooltipParam[]) => {
        const stage = stages[params[0]?.dataIndex ?? 0];
        return stage
          ? `${escape(DROP_OFF_STAGE_LABELS[stage.stage])} and no further<br>` +
              `<b>${formatCount(stage.left)}</b> of ${formatCount(stage.arrived)} gave up` +
              (stage.arrived ? `, ${rate(stage)}` : '') +
              (stage.medianSeconds === null
                ? ''
                : `<br>after ${spanEnd(stage.medianSeconds)} (median)`)
          : '';
      },
    },
    xAxis: { type: 'value', show: false },
    yAxis: {
      type: 'category',
      data: stages.map((stage) => DROP_OFF_STAGE_LABELS[stage.stage]),
      axisLine: { show: false },
    },
    series: [
      bar(
        'Gave up',
        SERIES_COLOURS[2],
        stages.map((stage) => stage.left),
      ),
      {
        ...bar(
          'Still around',
          SERIES_COLOURS[3],
          stages.map((stage) => stage.arrived - stage.left),
        ),
        label: {
          show: true,
          position: 'right',
          fontFamily: CHART_FONT_MONO,
          fontSize: 10,
          color: ink.ink2,
          formatter: ({ dataIndex }: { dataIndex: number }) => {
            const stage = stages[dataIndex];
            return stage?.arrived ? `${formatCount(stage.left, true)}  ${rate(stage)} gone` : '';
          },
        },
      },
    ],
  };
}

/**
 * Each cohort's share of returning visitors after 1, 7 and 30 days. A cell whose return day is not
 * final yet stays empty and says when it will be.
 */
export function retentionChart(retention: Retention, ink: ChartInk = readInk()): EChartsCoreOption {
  const offsets = [1, 7, 30];
  const cohorts = retention.cohorts.filter((cohort) => cohort.size > 0);
  const cells: [number, number, number | null][] = [];
  cohorts.forEach((cohort, row) => {
    offsets.forEach((offsetDays, column) => {
      const offset = cohort.offsets.find((one) => one.offsetDays === offsetDays);
      cells.push([
        column,
        row,
        offset?.rate === null || offset?.rate === undefined
          ? null
          : Math.round(offset.rate * 1000) / 10,
      ]);
    });
  });
  const highest = Math.max(10, ...cells.map((cell) => cell[2] ?? 0));
  return {
    grid: { left: 8, right: 8, top: 24, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'item',
      formatter: ({ value }: { value: [number, number, number | null] }) => {
        const cohort = cohorts[value[1]];
        const offset = cohort?.offsets.find((one) => one.offsetDays === offsets[value[0]]);
        if (!cohort) {
          return '';
        }
        const head = `Cohort of ${cohort.cohortDay} · ${formatCount(cohort.size)} people`;
        return offset?.rate === null || offset?.rate === undefined
          ? `${head}<br>Day ${offsets[value[0]]}: not final yet`
          : `${head}<br>Day ${offsets[value[0]]}: <b>${Math.round(offset.rate * 1000) / 10}%</b> (${formatCount(offset.retained ?? 0)})`;
      },
    },
    xAxis: {
      type: 'category',
      position: 'top',
      data: offsets.map((day) => `DAY ${day}`),
      splitArea: { show: false },
      axisLine: { show: false },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: cohorts.map((cohort) => `${cohort.cohortDay.slice(5)}  ·  ${formatCount(cohort.size)}`),
      axisLine: { show: false },
    },
    visualMap: {
      show: false,
      min: 0,
      max: highest,
      inRange: { color: [ink.raised, '#0e8a5a', '#10d275', '#ffd100'] },
    },
    series: [
      {
        type: 'heatmap',
        data: cells.map((cell) => ({
          value: cell[2] === null ? [cell[0], cell[1], '-'] : cell,
          label: {
            // Dark figures on the bright end of the scale, the page's ink on the dark end.
            color: cell[2] !== null && cell[2] / highest > 0.55 ? '#0b0a09' : ink.ink,
          },
        })),
        itemStyle: { borderColor: ink.panel, borderWidth: 3 },
        label: {
          show: true,
          fontFamily: CHART_FONT_MONO,
          fontSize: 10,
          formatter: ({ value }: { value: [number, number, number | string] }) =>
            typeof value[2] === 'number' ? `${value[2]}%` : '···',
        },
      },
    ],
  };
}

/** The last hour of consenting browsers stacked by activity, with the anonymous estimate apart. */
export interface PresenceExtras {
  /** Moments to draw across the chart, such as posts. */
  markers?: readonly Marker[];
  /** A slider and wheel zoom under the chart, for a long history. */
  zoom?: boolean;
}

export function presenceChart(
  samples: PresenceSample[],
  withAnonymous = true,
  ink: ChartInk = readInk(),
  extras: PresenceExtras = {},
): EChartsCoreOption {
  const first = Date.parse(samples[0]?.at ?? '');
  const last = Date.parse(samples.at(-1)?.at ?? '');
  const long = last - first > 86_400_000;
  const times = samples.map((sample) => (long ? instantLabel(sample.at) : sample.at.slice(11, 16)));
  const markerGroups = groupMarkers(extras.markers ?? [], (at) =>
    at >= first && at <= last ? samples.findIndex((sample) => Date.parse(sample.at) >= at) : -1,
  );
  const stacked = (name: string, colour: string, data: number[]): object => ({
    name,
    type: 'line',
    stack: 'browsers',
    showSymbol: false,
    lineStyle: { width: 1, color: colour },
    itemStyle: { color: colour },
    areaStyle: { color: colour, opacity: 0.45 },
    data,
  });
  return {
    grid: { left: 8, right: 8, top: 36, bottom: extras.zoom ? 44 : 4, containLabel: true },
    legend: { top: 0, left: 0 },
    tooltip: { trigger: 'axis' },
    dataZoom: extras.zoom
      ? [
          { type: 'inside', zoomOnMouseWheel: true, moveOnMouseMove: true },
          {
            type: 'slider',
            height: 18,
            bottom: 4,
            borderColor: ink.line,
            fillerColor: 'rgba(255, 209, 0, 0.12)',
            textStyle: { color: ink.ink3, fontFamily: CHART_FONT_MONO, fontSize: 9 },
          },
        ]
      : undefined,
    xAxis: { type: 'category', data: times, boundaryGap: false, axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', minInterval: 1 },
    series: [
      {
        ...(stacked(
          'Playing',
          ACTIVITY_COLOURS.playing,
          samples.map((s) => s.activeBrowsersPlaying),
        ) as Record<string, unknown>),
        markLine: markerLineOption(markerGroups, ink, true),
      },
      stacked(
        'Building',
        ACTIVITY_COLOURS.building,
        samples.map((s) => s.activeBrowsersBuilding),
      ),
      stacked(
        'Hosting',
        ACTIVITY_COLOURS.hosting,
        samples.map((s) => s.activeBrowsersHosting),
      ),
      stacked(
        'Browsing',
        ACTIVITY_COLOURS.browsing,
        samples.map(
          (s) =>
            s.activeBrowsers -
            s.activeBrowsersPlaying -
            s.activeBrowsersBuilding -
            s.activeBrowsersHosting,
        ),
      ),
      ...(withAnonymous
        ? [
            {
              name: 'Anonymous tabs (est.)',
              type: 'line',
              showSymbol: false,
              lineStyle: { type: [4, 3], width: 1.5, color: '#ff80a4' },
              itemStyle: { color: '#ff80a4' },
              data: samples.map((s) => s.anonTabs),
            },
            {
              name: 'Signed-in accounts',
              type: 'line',
              showSymbol: false,
              lineStyle: { width: 1.5, color: ink.ink },
              itemStyle: { color: ink.ink },
              data: samples.map((s) => s.accounts),
            },
          ]
        : []),
    ],
  };
}

/** How many ratings gave each score from 1 to 10, low scores in the warning ink and high in gold. */
export function scoreDistributionChart(
  distribution: number[],
  ink: ChartInk = readInk(),
): EChartsCoreOption {
  const colours: Record<ScoreTone, string> = {
    low: SERIES_COLOURS[4],
    mid: ink.ink3,
    high: SERIES_COLOURS[0],
  };
  const scores = Array.from({ length: 10 }, (_, index) => index + 1);
  return {
    grid: { left: 8, right: 8, top: 24, bottom: 4, containLabel: true },
    tooltip: {
      trigger: 'item',
      formatter: ({ name, value }: { name: string; value: number }) =>
        `Score ${escape(name)}<br><b>${formatCount(value)}</b>`,
    },
    xAxis: { type: 'category', data: scores.map(String) },
    yAxis: { type: 'value', minInterval: 1 },
    series: [
      {
        type: 'bar',
        barMaxWidth: 28,
        data: scores.map((score, index) => ({
          value: distribution[index] ?? 0,
          itemStyle: { color: colours[scoreTone(score)], borderRadius: [2, 2, 0, 0] },
        })),
        label: {
          show: true,
          position: 'top',
          fontFamily: CHART_FONT_MONO,
          fontSize: 10,
          color: ink.ink2,
          formatter: ({ value }: { value: number }) => (value ? formatCount(value, true) : ''),
        },
      },
    ],
  };
}

/**
 * The average score period by period, over how many ratings it was taken from. A period with no
 * rating has no average, and the line carries on across it rather than dropping to zero.
 */
export function ratingTrendChart(
  buckets: RatingBucket[],
  grain: Grain,
  ink: ChartInk = readInk(),
): EChartsCoreOption {
  return {
    grid: { left: 8, right: 8, top: 36, bottom: 4, containLabel: true },
    legend: { top: 0, left: 0 },
    tooltip: { trigger: 'axis' },
    xAxis: {
      type: 'category',
      data: buckets.map((bucket) => periodLabel(bucket.start, grain)),
      boundaryGap: true,
    },
    yAxis: [
      { type: 'value', position: 'left', min: 0, max: 10, interval: 2 },
      {
        type: 'value',
        position: 'right',
        minInterval: 1,
        splitLine: { show: false },
        axisLabel: { color: ink.ink3 },
      },
    ],
    series: [
      {
        name: 'Ratings',
        type: 'bar',
        yAxisIndex: 1,
        barMaxWidth: 22,
        data: buckets.map((bucket) => bucket.count),
        itemStyle: { color: SERIES_COLOURS[1], opacity: 0.45, borderRadius: [2, 2, 0, 0] },
      },
      {
        name: 'Average',
        type: 'line',
        data: buckets.map((bucket) =>
          bucket.average === null ? null : Math.round(bucket.average * 10) / 10,
        ),
        connectNulls: true,
        showSymbol: buckets.length <= SYMBOL_LIMIT,
        symbol: 'rect',
        symbolSize: 5,
        itemStyle: { color: SERIES_COLOURS[0] },
        lineStyle: { width: 2 },
      },
    ],
  };
}

/** A small trend with no axes, behind a headline number. */
export function sparkline(values: number[], colour: string = SERIES_COLOURS[0]): EChartsCoreOption {
  return {
    grid: { left: 0, right: 0, top: 2, bottom: 0 },
    xAxis: {
      type: 'category',
      show: false,
      boundaryGap: false,
      data: values.map((_, index) => index),
    },
    yAxis: { type: 'value', show: false, min: 0 },
    series: [
      {
        type: 'line',
        data: values,
        showSymbol: false,
        lineStyle: { width: 1.5, color: colour },
        areaStyle: { color: colour, opacity: 0.15 },
      },
    ],
  };
}
