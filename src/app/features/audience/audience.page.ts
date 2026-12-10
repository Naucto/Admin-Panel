import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  resource,
  signal,
} from '@angular/core';

import { combine } from '../../charts/derived';
import {
  dropOffChart,
  dropOffStagesChart,
  firstActionChart,
  rankedBars,
  retentionChart,
  trendChart,
} from '../../charts/options';
import { type ChartInk, SERIES_COLOURS } from '../../charts/palette';
import { shapeOf, total } from '../../charts/series-data';
import { AnalyticsApi } from '../../core/analytics.api';
import { FiltersStore } from '../../core/filters.store';
import {
  DIMENSION_LABELS,
  FIRST_ACTION_LABELS,
  formatCount,
  formatDuration,
  formatMetric,
} from '../../core/metric-catalog';
import type { RetentionKind, Series } from '../../core/types';
import { BreakdownViewComponent } from '../../ui/breakdown-view.component';
import { ChartDirective } from '../../ui/chart.directive';
import { PanelComponent } from '../../ui/panel.component';
import { panelError, panelState } from '../../ui/panel-state';
import { SegmentedComponent } from '../../ui/segmented.component';
import { StatTileComponent } from '../../ui/stat-tile.component';

const METRICS = [
  'visitors',
  'visitors_new',
  'visitors_returning',
  'sessions',
  'sessions_bounced',
  'session_seconds_total',
  'session_seconds_median',
] as const;

const DIMENSIONS = [
  'country',
  'device',
  'browser',
  'os',
  'screen',
  'language',
  'referrer',
  'utm_source',
  'utm_campaign',
] as const;
type Dimension = (typeof DIMENSIONS)[number];

const share = (part: number, whole: number): number | null =>
  whole > 0 ? Math.round((part / whole) * 100) : null;

const SHARE_DIMENSIONS: readonly Dimension[] = ['device', 'browser', 'os', 'screen'];

@Component({
  selector: 'nc-audience-page',
  imports: [
    BreakdownViewComponent,
    ChartDirective,
    PanelComponent,
    SegmentedComponent,
    StatTileComponent,
  ],
  templateUrl: './audience.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class AudiencePage {
  private readonly api = inject(AnalyticsApi);
  protected readonly filters = inject(FiltersStore);

  protected readonly series = resource({
    params: () => ({ grain: this.filters.grain(), range: this.filters.range() }),
    loader: ({ params }) => this.api.seriesSet(METRICS, params.grain, params.range),
  });

  protected readonly dimension = signal<Dimension>('country');
  protected readonly dimensions = DIMENSIONS.map((value) => ({
    value,
    label: DIMENSION_LABELS[value] ?? value,
  }));
  protected readonly breakdown = resource({
    params: () => ({ dimension: this.dimension(), range: this.filters.range() }),
    loader: ({ params }) => this.api.breakdown('sessions', params.dimension, params.range),
  });
  protected readonly preferDonut = computed(() => SHARE_DIMENSIONS.includes(this.dimension()));
  protected readonly breakdownHint = computed(
    () =>
      `Sessions started in ${this.filters.rangeName()}, by ${(DIMENSION_LABELS[this.dimension()] ?? this.dimension()).toLowerCase()}`,
  );

  protected readonly pages = resource({
    params: () => this.filters.range(),
    loader: ({ params }) => this.api.breakdown('pageviews', 'route', params),
  });

  protected readonly firstAction = resource({
    params: () => this.filters.range(),
    loader: ({ params }) => this.api.firstAction(params),
  });

  protected readonly retentionKind = signal<RetentionKind>('VISITOR');
  protected readonly retentionKinds = [
    { value: 'VISITOR' as const, label: 'Browsers' },
    { value: 'ACCOUNT' as const, label: 'Accounts' },
  ];
  protected readonly retention = resource({
    params: () => ({ kind: this.retentionKind(), range: this.filters.range() }),
    loader: ({ params }) => this.api.retention(params.kind, params.range),
  });

  private emptyOf(names: readonly string[]) {
    return (set: Record<string, Series>) =>
      ['empty', 'zero'].includes(
        shapeOf(names.map((name) => set[name]).filter((one): one is Series => !!one)),
      );
  }

  protected readonly visitorsState = computed(() =>
    panelState(this.series, this.emptyOf(['visitors_new', 'visitors_returning'])),
  );
  protected readonly visitors = computed(() => {
    const set = this.series.value();
    const grain = this.filters.grain();
    if (!set?.['visitors_new'] || !set['visitors_returning']) {
      return null;
    }
    const lines = [
      {
        series: set['visitors_new'],
        kind: 'bar' as const,
        stack: 'visitors',
        colour: SERIES_COLOURS[0],
      },
      {
        series: set['visitors_returning'],
        kind: 'bar' as const,
        stack: 'visitors',
        colour: SERIES_COLOURS[1],
      },
    ];
    return (ink: ChartInk) => trendChart(lines, grain, ink);
  });
  protected readonly visitorTotals = computed(() => {
    const set = this.series.value();
    if (!set?.['visitors_new'] || !set['visitors_returning']) {
      return null;
    }
    const fresh = total(set['visitors_new']);
    const returning = total(set['visitors_returning']);
    return {
      fresh: formatMetric('visitors_new', fresh),
      returning: formatMetric('visitors_returning', returning),
      share: fresh + returning > 0 ? Math.round((returning / (fresh + returning)) * 100) : null,
    };
  });

  protected readonly sessionsState = computed(() =>
    panelState(this.series, this.emptyOf(['sessions'])),
  );
  protected readonly sessions = computed(() => {
    const set = this.series.value();
    const grain = this.filters.grain();
    if (!set?.['sessions'] || !set['sessions_bounced']) {
      return null;
    }
    const bounce = combine(
      'bounce_rate',
      set['sessions_bounced'],
      set['sessions'],
      (bounced, all) => Math.round((bounced / all) * 1000) / 10,
    );
    const lines = [
      { series: set['sessions'], kind: 'bar' as const, colour: SERIES_COLOURS[1] },
      { series: bounce, rightAxis: true, colour: SERIES_COLOURS[2] },
    ];
    return (ink: ChartInk) => trendChart(lines, grain, ink);
  });

  protected readonly lengthState = computed(() =>
    panelState(this.series, this.emptyOf(['session_seconds_median', 'session_seconds_total'])),
  );
  protected readonly length = computed(() => {
    const set = this.series.value();
    const grain = this.filters.grain();
    if (!set?.['session_seconds_median'] || !set['session_seconds_total'] || !set['sessions']) {
      return null;
    }
    const mean = combine(
      'session_seconds_mean',
      set['session_seconds_total'],
      set['sessions'],
      (seconds, sessions) => seconds / sessions,
    );
    const lines = [
      { series: set['session_seconds_median'], colour: SERIES_COLOURS[3], area: true },
      { series: mean, colour: SERIES_COLOURS[4] },
    ];
    return (ink: ChartInk) => trendChart(lines, grain, ink);
  });

  protected readonly breakdownState = computed(() =>
    panelState(this.breakdown, (value) => value.values.every((item) => item.value === 0)),
  );
  protected readonly pagesState = computed(() =>
    panelState(this.pages, (value) => value.values.every((item) => item.value === 0)),
  );

  protected readonly firstActionState = computed(() =>
    panelState(this.firstAction, (value) => value.acted === 0),
  );
  protected readonly firstActionOption = computed(() => {
    const value = this.firstAction.value();
    return value ? (ink: ChartInk) => firstActionChart(value, ink) : null;
  });
  protected readonly firstActionTotals = computed(() => {
    const value = this.firstAction.value();
    if (!value || value.medianSeconds === null) {
      return null;
    }
    return {
      median: formatDuration(value.medianSeconds),
      acted: formatCount(value.acted),
      share: Math.round((value.acted / value.arrived) * 100),
      kinds: value.kinds.map((kind) => ({
        label: FIRST_ACTION_LABELS[kind.kind],
        visitors: formatCount(kind.visitors),
        median: kind.medianSeconds === null ? null : formatDuration(kind.medianSeconds),
      })),
    };
  });

  protected readonly retentionState = computed(() =>
    panelState(this.retention, (value) => value.cohorts.every((cohort) => cohort.size === 0)),
  );
  protected readonly retentionOption = computed(() => {
    const value = this.retention.value();
    return value ? (ink: ChartInk) => retentionChart(value, ink) : null;
  });
  protected readonly retentionHeight = computed(() => {
    const rows = this.retention.value()?.cohorts.filter((cohort) => cohort.size > 0).length ?? 0;
    return Math.max(200, Math.min(640, 48 + rows * 30));
  });

  protected readonly dropOff = resource({
    params: () => this.filters.range(),
    loader: ({ params }) => this.api.dropOff(params),
  });

  protected readonly dropOffTiles = computed(() => {
    const value = this.dropOff.value();
    if (!value) {
      return null;
    }
    const gone = share(value.left, value.arrived);
    const oneVisit = share(value.leftAfterOneVisit, value.left);
    return {
      arrived: value.arrived,
      arrivedDisplay: formatCount(value.arrived),
      gone,
      goneDisplay: gone === null ? '--' : `${gone}%`,
      goneNote: `${formatCount(value.left)} not seen for ${value.inactiveDays} days or more`,
      oneVisit,
      oneVisitDisplay: oneVisit === null ? '--' : `${oneVisit}%`,
      oneVisitNote: `${formatCount(value.leftAfterOneVisit)} left without coming back once`,
      median: value.medianSeconds,
      medianDisplay: value.medianSeconds === null ? '--' : formatDuration(value.medianSeconds),
    };
  });

  /** Nobody arrived, or nobody has been away long enough to count as gone. */
  protected readonly dropOffLeftState = computed(() =>
    panelState(this.dropOff, (value) => value.left === 0),
  );
  protected readonly dropOffStagesState = computed(() =>
    panelState(this.dropOff, (value) => value.arrived === 0),
  );
  protected readonly dropOffHint = computed(
    () =>
      `A browser has left once it has not been seen for ${this.dropOff.value()?.inactiveDays ?? 7} days.`,
  );

  protected readonly dropOffWhen = computed(() => {
    const value = this.dropOff.value();
    return value ? (ink: ChartInk) => dropOffChart(value, ink) : null;
  });
  protected readonly dropOffStages = computed(() => {
    const value = this.dropOff.value();
    return value ? (ink: ChartInk) => dropOffStagesChart(value, ink) : null;
  });
  protected readonly dropOffLastPages = computed(() => {
    const pages = this.dropOff.value()?.lastPages;
    return pages
      ? rankedBars(
          pages.map((page) => ({ label: page.route, value: page.visitors })),
          'visitors',
          SERIES_COLOURS[2],
        )
      : null;
  });

  protected readonly panelError = panelError;
}
