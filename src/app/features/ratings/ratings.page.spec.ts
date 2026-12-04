import { ApplicationRef, NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AuthStore } from '../../core/auth.store';
import type { Rating, RatingSummary } from '../../core/types';
import { UserFeedbackApi } from '../../core/user-feedback.api';
import { ChartDirective } from '../../ui/chart.directive';
import { FeedbackService } from '../../ui/feedback.service';
import RatingsPage from './ratings.page';

const RATING: Rating = {
  id: '3f2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d',
  score: 3,
  reasons: ['BUGS'],
  liked: null,
  improve: 'Loading takes too long',
  role: 'PLAYER',
  origin: 'PROMPT',
  createdAt: '2026-11-20T10:00:00.000Z',
  account: {
    id: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
    username: 'mira',
    nickname: null,
    email: null,
    role: 'User',
    createdAt: '2026-11-01T10:00:00.000Z',
    profileUrl: null,
    deleted: false,
  },
  release: null,
  bugReportIds: [],
};

const SUMMARY: RatingSummary = {
  count: 1,
  average: 3,
  lowShare: 1,
  distribution: [0, 0, 1, 0, 0, 0, 0, 0, 0, 0],
  player: { count: 1, average: 3 },
  creator: { count: 0, average: null },
  series: [],
};

describe('the ratings page', () => {
  const ratings = vi.fn<UserFeedbackApi['ratings']>();
  const ratingSummary = vi.fn<UserFeedbackApi['ratingSummary']>();
  const deleteReport = vi.fn<UserFeedbackApi['deleteReport']>();

  beforeEach(() => {
    ratings.mockReset().mockResolvedValue({ items: [RATING], total: 1, page: 1, limit: 20 });
    ratingSummary.mockReset().mockResolvedValue(SUMMARY);
    deleteReport.mockReset().mockResolvedValue();
  });

  /** The page with its one rating opened in full, where the control that deletes it sits. */
  async function open(isAdmin: boolean): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: UserFeedbackApi, useValue: { ratings, ratingSummary, deleteReport } },
        { provide: AuthStore, useValue: { isAdmin: signal(isAdmin) } },
      ],
    });
    // jsdom lays nothing out, so a chart has no box to draw in.
    TestBed.overrideComponent(RatingsPage, {
      remove: { imports: [ChartDirective] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
    const fixture = TestBed.createComponent(RatingsPage);
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    host.querySelector<HTMLElement>('tbody tr')?.click();
    await fixture.whenStable();
    return host;
  }

  const deleteButton = (host: HTMLElement): HTMLButtonElement | undefined =>
    [...host.querySelectorAll('button')].find((button) => button.textContent.includes('Delete'));

  it('offers a viewer no way to delete a rating', async () => {
    const host = await open(false);

    expect(host.textContent).toContain('Loading takes too long');
    expect(deleteButton(host)).toBeUndefined();
  });

  it('deletes the rating for an admin who confirms, and reads the list and the figures again', async () => {
    const host = await open(true);

    deleteButton(host)?.click();
    expect(deleteReport).not.toHaveBeenCalled();
    TestBed.inject(FeedbackService).answer(true);
    await TestBed.inject(ApplicationRef).whenStable();

    expect(deleteReport).toHaveBeenCalledWith(RATING.id);
    expect(ratings).toHaveBeenCalledTimes(2);
    expect(ratingSummary).toHaveBeenCalledTimes(2);
    expect(deleteButton(host)).toBeUndefined();
  });

  it('keeps the rating when the admin backs out', async () => {
    const host = await open(true);

    deleteButton(host)?.click();
    TestBed.inject(FeedbackService).answer(false);
    await TestBed.inject(ApplicationRef).whenStable();

    expect(deleteReport).not.toHaveBeenCalled();
  });
});
