import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { of, Subject, throwError } from 'rxjs';
import { ActivatedRoute, Router } from '@angular/router';
import { NGXLogger } from 'ngx-logger';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { FundingSubmissionListGrantDto, FundingSubmissionsService } from '@cbiit/i2efsws-lib';
import { AppPropertiesService, LoaderService } from '@cbiit/i2ecui-lib';
import { HttpClient } from '@angular/common/http';
import { HttpErrorResponse } from '@angular/common/http';

import { SearchListsComponent } from './search-lists.component';
import { FundingSubmDropdownLookupService } from '../funding-subm-dropdown-lookup.service';
import { AppUserSessionService } from 'src/app/service/app-user-session.service';

describe('NCI Decision column formatting', () => {
  for (const nciDecision of ['Approve', 'Rejected', 'Hold'] as const) {
    it(`displays unlocked ${nciDecision} with the decision-maker and date`, () => {
      expect(SearchListsComponent.formatNciDecision({
        nciDecision,
        nciDecisionByName: 'Example, Alex',
        nciDecisionDate: new Date(2026, 9, 29)
      })).toBe(`${nciDecision} by Example, Alex on 10/29/2026`);
    });
  }

  it('uses lock metadata instead of decision metadata when locked', () => {
    expect(SearchListsComponent.formatNciDecision({
      nciDecision: 'Approve',
      nciDecisionByName: 'Example, Alex',
      nciDecisionDate: new Date(2026, 9, 28),
      lockedBy: 'Example, Jordan',
      lockedDate: new Date(2026, 9, 29)
    })).toBe('Approve and locked by Example, Jordan on 10/29/2026');
  });

  it('renders nothing without a decision even when unlocked metadata exists', () => {
    expect(SearchListsComponent.formatNciDecision({
      nciDecisionByName: 'Example, Alex', nciDecisionDate: new Date(2026, 9, 29)
    })).toBe('');
  });

  it('does not display incomplete or invalid unlocked metadata', () => {
    expect(SearchListsComponent.formatNciDecision({
      nciDecision: 'Hold', nciDecisionDate: new Date(2026, 9, 29)
    })).toBe('Hold');
    expect(SearchListsComponent.formatNciDecision({
      nciDecision: 'Hold', nciDecisionByName: 'Example, Alex', nciDecisionDate: '2026-02-30'
    } as unknown as FundingSubmissionListGrantDto)).toBe('Hold');
  });

  it('displays the locked decision, recorded user, and date', () => {
    expect(SearchListsComponent.formatNciDecision({
      nciDecision: 'Approve', lockedBy: 'Example, Alex', lockedDate: new Date(2026, 9, 29)
    })).toBe('Approve and locked by Example, Alex on 10/29/2026');
  });

  it('preserves the calendar date from the API timestamp', () => {
    expect(SearchListsComponent.formatNciDecision({
      nciDecision: 'Rejected', lockedBy: 'Example, Alex', lockedDate: '2026-10-29T00:00:00Z'
    } as any)).toBe('Rejected and locked by Example, Alex on 10/29/2026');
  });

  it('renders nothing without a decision even when lock metadata exists', () => {
    expect(SearchListsComponent.formatNciDecision({
      lockedBy: 'Example, Alex', lockedDate: new Date(2026, 9, 29)
    })).toBe('');
    expect(SearchListsComponent.formatNciDecision(null)).toBe('');
  });

  it('retains unlocked decisions when decision metadata is unavailable', () => {
    expect(SearchListsComponent.formatNciDecision({ nciDecision: 'Hold' })).toBe('Hold');
  });

  it('does not display incomplete or invalid lock metadata', () => {
    expect(SearchListsComponent.formatNciDecision({
      nciDecision: 'Approve', lockedDate: new Date(2026, 9, 29)
    })).toBe('Approve');
    expect(SearchListsComponent.formatNciDecision({
      nciDecision: 'Approve', lockedBy: 'Example, Alex', lockedDate: '2026-02-30'
    } as any)).toBe('Approve');
  });
});

describe('SearchListsComponent — unsaved-changes warning trigger coverage (FS-2045)', () => {
  let component: SearchListsComponent;
  let fixture: ComponentFixture<SearchListsComponent>;
  let routerSpy: jasmine.SpyObj<Router>;
  let modalServiceSpy: jasmine.SpyObj<NgbModal>;
  let modalRefSpy: jasmine.SpyObj<any>;
  let fundingSubmissionsServiceSpy: any;

  // Minimal stand-in for the dynamically created GrantDetailComponent ComponentRef
  // that executeWithUnsavedGuard()/hasUnsavedDetailEdits() actually query.
  function fakeDetailComponentRef(hasUnsavedChanges: boolean, opts: { saveInProgress?: boolean; suppressLeavePrompt?: boolean } = {}) {
    return {
      instance: {
        hasUnsavedChanges: () => hasUnsavedChanges,
        isSaveInProgress: () => !!opts.saveInProgress,
        consumeSuppressNextLeavePrompt: () => !!opts.suppressLeavePrompt,
        forceDiscardAndClose: jasmine.createSpy('forceDiscardAndClose')
      },
      destroy: jasmine.createSpy('destroy')
    };
  }

  function renderRemoveGrantsWarningModal() {
    const viewRef = (component as any).removeGrantsWarningModalRef.createEmbeddedView({});
    viewRef.detectChanges();
    const host = document.createElement('div');
    viewRef.rootNodes.forEach((node: Node) => host.appendChild(node));
    document.body.appendChild(host);
    return { host, viewRef };
  }

  function renderSendGrantsInDraftWarningModal() {
    const viewRef = (component as any).sendGrantsInDraftWarningModalRef.createEmbeddedView({});
    viewRef.detectChanges();
    const host = document.createElement('div');
    viewRef.rootNodes.forEach((node: Node) => host.appendChild(node));
    document.body.appendChild(host);
    return { host, viewRef };
  }

  function renderSendGrantsToOefiaModal() {
    const viewRef = (component as any).sendGrantsToOefiaModalTemplate.createEmbeddedView({});
    viewRef.detectChanges();
    const host = document.createElement('div');
    viewRef.rootNodes.forEach((node: Node) => host.appendChild(node));
    document.body.appendChild(host);
    return { host, viewRef };
  }

  const testWindow = window as unknown as { $: unknown };
  let originalJquery: unknown;

  beforeEach(async () => {
    // The component's ngOnInit() touches the global jQuery/DataTables plugin object
    // ($.fn.DataTable.ext.pager.numbers_length) which isn't loaded in the Karma test env.
    originalJquery = testWindow.$;
    testWindow.$ = { fn: { DataTable: { ext: { pager: {} } } } };

    routerSpy = jasmine.createSpyObj('Router', ['navigate']);
    modalRefSpy = jasmine.createSpyObj('NgbModalRef', ['close', 'dismiss']);
    modalServiceSpy = jasmine.createSpyObj('NgbModal', ['open']);
    modalServiceSpy.open.and.returnValue(modalRefSpy);

    fundingSubmissionsServiceSpy = jasmine.createSpyObj('FundingSubmissionsService', [
      'getListDetail', 'getListStatusHistory', 'removeGrantsFromList', 'sendListToDocsForReview',
      'sendListToOefiaForReview', 'sendListToNciDirectorForReview'
    ]);
    fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({} as any));
    fundingSubmissionsServiceSpy.getListStatusHistory.and.returnValue(of([] as any));
    fundingSubmissionsServiceSpy.sendListToDocsForReview.and.returnValue(of(1 as any));
    fundingSubmissionsServiceSpy.sendListToOefiaForReview.and.returnValue(of(1 as any));
    fundingSubmissionsServiceSpy.sendListToNciDirectorForReview.and.returnValue(of(1 as any));

    const propertiesServiceSpy = jasmine.createSpyObj('AppPropertiesService', ['getProperty']);
    propertiesServiceSpy.getProperty.and.callFake((key: string) =>
      key === 'TECH_SUPPORT_EMAIL' ? 'tech-support@example.test' : 'http://example/');
    const loaderServiceSpy = jasmine.createSpyObj('LoaderService', ['show', 'hide']);
    const userSessionServiceSpy = jasmine.createSpyObj('AppUserSessionService', [
      'hasRole', 'getDocFundingSubmissionCoordinatorDocAbbrevs'
    ]);
    userSessionServiceSpy.hasRole.and.returnValue(false);
    userSessionServiceSpy.getDocFundingSubmissionCoordinatorDocAbbrevs.and.returnValue([]);

    const dropdownLookupServiceSpy = jasmine.createSpyObj('FundingSubmDropdownLookupService', ['getDocDecisions']);
    dropdownLookupServiceSpy.getDocDecisions.and.returnValue(of([
      { id: 'Pay', text: 'Pay' },
      { id: 'Do Not Pay', text: 'Do Not Pay' }
    ]));

    await TestBed.configureTestingModule({
      declarations: [SearchListsComponent],
      schemas: [NO_ERRORS_SCHEMA],
      providers: [
        { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        { provide: Router, useValue: routerSpy },
        { provide: NGXLogger, useValue: jasmine.createSpyObj('NGXLogger', ['debug', 'error', 'warn']) },
        { provide: LoaderService, useValue: loaderServiceSpy },
        { provide: AppPropertiesService, useValue: propertiesServiceSpy },
        { provide: FundingSubmissionsService, useValue: fundingSubmissionsServiceSpy },
        { provide: HttpClient, useValue: jasmine.createSpyObj('HttpClient', ['post']) },
        { provide: NgbModal, useValue: modalServiceSpy },
        { provide: FundingSubmDropdownLookupService, useValue: dropdownLookupServiceSpy },
        { provide: AppUserSessionService, useValue: userSessionServiceSpy }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(SearchListsComponent);
    component = fixture.componentInstance;
    // ngOnInit only (skip ngAfterViewInit — that wires up the live DataTables instance,
    // which isn't needed to exercise the guard logic under test here).
    fixture.detectChanges();
  });

  afterEach(() => {
    testWindow.$ = originalJquery;
  });

  it('discards detail edits after document confirmation so the route guard does not prompt again', () => {
    const detailRef = fakeDetailComponentRef(true);
    const hasUnsavedChanges = spyOn(detailRef.instance, 'hasUnsavedChanges').and.returnValue(true);
    detailRef.instance.forceDiscardAndClose.and.callFake(() => hasUnsavedChanges.and.returnValue(false));
    (component as any).detailComponentsByApplId.set(100, detailRef);

    component.onFundingDocumentNavigationConfirmed();

    expect(detailRef.instance.forceDiscardAndClose).toHaveBeenCalledTimes(1);
    expect(component.canDeactivate()).toBeTrue();
    expect(modalServiceSpy.open).not.toHaveBeenCalled();
  });

  describe('Bulk Edit selection restoration', () => {
    it('consumes selection state so a refreshed page does not restore it again', () => {
      const previousState = history.state;
      const refreshedFixture = TestBed.createComponent(SearchListsComponent);
      try {
        history.replaceState({
          navigationId: 7,
          selectionListId: 42,
          selectedApplIds: [100]
        }, document.title);
        TestBed.inject(ActivatedRoute).queryParams = of({ listId: '42' });
        fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({ grants: [{ applId: 100 }] }));

        component.ngOnInit();

        expect(component.selectedRows.has(100)).toBeTrue();
        expect(history.state).toEqual({ navigationId: 7 });

        fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({ grants: [{ applId: 100 }] }));
        refreshedFixture.componentInstance.ngOnInit();

        expect(refreshedFixture.componentInstance.selectedRows.size).toBe(0);
        const callback = jasmine.createSpy('callback');
        refreshedFixture.componentInstance.ajaxCall(refreshedFixture.componentInstance, {}, callback);
        expect(callback.calls.mostRecent().args[0].data[0].selected).toBeFalsy();
      } finally {
        refreshedFixture.destroy();
        history.replaceState(previousState, document.title);
      }
    });

    it('saves selected IDs on the current history entry for browser Back', () => {
      const replaceState = spyOn(history, 'replaceState');
      component.listId = 42;
      component.selectedRows.set(100, { applId: 100 });
      component.selectedRows.set(200, { applId: 200 });

      component.onBulkEdit();

      expect(replaceState).toHaveBeenCalledWith(jasmine.objectContaining({
        selectionListId: 42,
        selectedApplIds: [100, 200]
      }), document.title);
      expect(routerSpy.navigate).toHaveBeenCalled();
    });

    it('restores matching rows from fresh list data and drops missing IDs', () => {
      spyOnProperty(history, 'state', 'get').and.returnValue({
        selectionListId: 42,
        selectedApplIds: [100, 200, 999]
      });
      TestBed.inject(ActivatedRoute).queryParams = of({ listId: '42' });
      const grants = [
        { applId: 100, doc: 'DCB', docNotes: 'Saved bulk edit' },
        { applId: 200, doc: 'DCB' },
        { applId: 300, doc: 'DCB' }
      ];
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({ grants }));

      component.ngOnInit();

      expect(Array.from(component.selectedRows.keys())).toEqual([100, 200]);
      expect(component.selectedRows.get(100)).toBe(grants[0]);
      expect(component.selectedRows.get(100).docNotes).toBe('Saved bulk edit');
      const callback = jasmine.createSpy('callback');
      component.ajaxCall(component, {}, callback);
      expect(callback.calls.mostRecent().args[0].data.map(grant => !!grant.selected))
        .toEqual([true, true, false]);

      component.resetTable();
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({ grants: [{ applId: 100 }] }));
      (component as any).loadListMeta();
      expect(component.selectedRows.size).toBe(0);
    });

    it('does not restore selection from a different list', () => {
      spyOnProperty(history, 'state', 'get').and.returnValue({
        selectionListId: 41,
        selectedApplIds: [100]
      });
      TestBed.inject(ActivatedRoute).queryParams = of({ listId: '42' });
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({ grants: [{ applId: 100 }] }));

      component.ngOnInit();

      expect(component.selectedRows.size).toBe(0);
    });
  });

  describe('add-grants destination feedback (FS-2411)', () => {
    it('captures summary and all pairs before clearing history and renders each as text', () => {
      const summary = 'Success! 1 out of 5 were successfully added to the list.';
      const messages = [
        'The following applications were not added because an Original and Amendment application for the same grant cannot be included in the same Funding List: Original1 and Amendment1.',
        'The following applications were not added because an Original and Amendment application for the same grant cannot be included in the same Funding List: <img src=x> and <b>Amendment2</b>.'
      ];
      history.replaceState({ successMessage: summary, originalAmendmentConflictMessages: messages }, document.title);
      const replaceState = spyOn(history, 'replaceState').and.callThrough();

      component.ngOnInit();
      fixture.detectChanges();

      expect(component.saveSuccessMessage).toBe(summary);
      expect(component.originalAmendmentConflictMessages).toEqual(messages);
      expect(replaceState).toHaveBeenCalledWith({}, document.title);
      expect(history.state.successMessage).toBeUndefined();
      expect(history.state.originalAmendmentConflictMessages).toBeUndefined();
      const alert: HTMLElement = fixture.nativeElement.querySelector('.save-success-row');
      expect(alert.textContent).toContain(summary);
      expect(Array.from(alert.querySelectorAll('li')).map(li => li.textContent)).toEqual(messages);
      expect(alert.querySelector('img')).toBeNull();
      expect(alert.querySelector('li b')).toBeNull();
    });

    it('retains the existing summary-only behavior and clears stale pair feedback', () => {
      component.originalAmendmentConflictMessages = ['stale'];
      history.replaceState({ successMessage: 'Success! 2 out of 2 were successfully added to the list.' }, document.title);
      component.ngOnInit();
      fixture.detectChanges();
      expect(component.originalAmendmentConflictMessages).toEqual([]);
      expect(fixture.nativeElement.querySelector('.save-success-row').textContent).toContain('Success! 2 out of 2');
      expect(fixture.nativeElement.querySelector('.save-success-row li')).toBeNull();
    });

    it('renders advanced review rejections alongside pair conflicts and consumes the navigation state', () => {
      const summary = 'Success! 1 out of 4 were successfully added to the list.';
      const pairs = ['Original and amendment were not added.'];
      const rejected = ['<img src=x> was not added because its DOC is in review (OEFIA).',
        'Application ID 13 was not added because its DOC is in review (DIRECTOR).'];
      const previousState = history.state;
      try {
        history.replaceState({
          successMessage: summary, originalAmendmentConflictMessages: pairs,
          advancedDocStageRejectionMessages: rejected
        }, document.title);
        component.ngOnInit();
        fixture.detectChanges();
        const alert: HTMLElement = fixture.nativeElement.querySelector('.save-success-row');
        expect(alert.textContent).toContain(summary);
        expect(Array.from(alert.querySelectorAll('li')).map(li => li.textContent)).toEqual([...pairs, ...rejected]);
        expect(alert.querySelector('img')).toBeNull();
        expect(history.state.advancedDocStageRejectionMessages).toBeUndefined();
      } finally {
        history.replaceState(previousState, document.title);
      }
    });
  });

  describe('SearchListsComponent — NDIRD review tabs (FS-2271)', () => {
    let component: SearchListsComponent;

    beforeEach(() => {
      component = Object.create(SearchListsComponent.prototype) as SearchListsComponent;
      component.isNciDirector = true;
      component.selectedNciTab = 'all';
      component.selectedRows = new Map<number, any>();
      (component as any).detailComponentsByApplId = new Map();
      (component as any).cachedGrants = [
        { applId: 1, nciDecision: null, recusedFlag: false, reviewStatusCode: 'DIRECTORREVIEW' },
        { applId: 2, nciDecision: undefined, recusedFlag: false, reviewStatusCode: 'DIRECTORREVIEW' },
        { applId: 3, nciDecision: 'Approve', recusedFlag: false },
        { applId: 4, nciDecision: 'Hold', recusedFlag: true },
        { applId: 5, nciDecision: 'Rejected', recusedFlag: false }
      ];
    });

    function filteredRows(tab: SearchListsComponent['selectedNciTab']): any[] {
      component.selectedNciTab = tab;
      let result: any[];
      component.ajaxCall(component, {}, response => result = response.data);
      return result;
    }

    it('filters using raw API decisions and treats null and undefined as pending', () => {
      expect(filteredRows('all').map(row => row.applId)).toEqual([1, 2, 3, 4, 5]);
      expect(filteredRows('pending').map(row => row.applId)).toEqual([1, 2]);
      expect(filteredRows('approved').map(row => row.applId)).toEqual([3]);
      expect(filteredRows('hold').map(row => row.applId)).toEqual([4]);
      expect(filteredRows('rejected').map(row => row.applId)).toEqual([5]);
    });

    it('FS-2684: excludes recused, decided, and non-director-review grants from Pending Review', () => {
      (component as any).cachedGrants = [
        { applId: 1, nciDecision: null, recusedFlag: false, reviewStatusCode: 'DIRECTORREVIEW' },
        { applId: 2, nciDecision: '', recusedFlag: false, reviewStatus: 'NCI Director Review' },
        { applId: 3, nciDecision: null, recusedFlag: true, reviewStatusCode: 'DIRECTORREVIEW' },
        { applId: 4, nciDecision: 'Approve', reviewStatusCode: 'DIRECTORREVIEW' },
        { applId: 5, nciDecision: 'Hold', reviewStatusCode: 'DIRECTORREVIEW' },
        { applId: 6, nciDecision: 'Rejected', reviewStatusCode: 'DIRECTORREVIEW' },
        { applId: 7, nciDecision: null, reviewStatusCode: 'DRAFT', reviewStatus: 'NCI Director Review' },
        { applId: 8, nciDecision: null, reviewStatus: 'DOC Review' },
        { applId: 9, nciDecision: null }
      ];

      expect(filteredRows('pending').map(row => row.applId)).toEqual([1, 2]);
      expect(filteredRows('recusals').map(row => row.applId)).toEqual([3]);
      expect(filteredRows('all').length).toBe(9);
    });

    it('keeps recusals as an overlapping category', () => {
      expect(filteredRows('recusals').map(row => row.applId)).toEqual([4]);
    });

    it('preserves the typed review status code in the authorized row payload', () => {
      expect(filteredRows('all')[0].reviewStatusCode).toBe('DIRECTORREVIEW');
    });

    it('clears selections and expanded details when the tab changes', () => {
      const detailRef = { destroy: jasmine.createSpy('destroy') };
      (component as any).detailComponentsByApplId.set(4, detailRef);
      component.selectedRows.set(4, (component as any).cachedGrants[3]);
      const dt = {
        rows: () => ({ every: () => undefined }),
        table: () => ({ container: () => document.createElement('div') }),
        ajax: { reload: jasmine.createSpy('reload') }
      };
      (component as any).dtElement = {
        dtInstance: Promise.resolve(dt)
      };

      component.onNciTabChange('approved');

      expect(component.selectedRows.size).toBe(0);
      expect(detailRef.destroy).toHaveBeenCalled();
      expect(component.selectedNciTab).toBe('approved');
    });
  });

  it('hides the Review Status card for NDIRD users', () => {
    component.isNciDirector = true;
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Review Status');
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('Review status date display (FS-2341)', () => {
    it('formats the review status date as a zero-padded calendar date', () => {
      expect(SearchListsComponent.formatReviewStatusWithDate('DOC Review', '2026-03-04'))
        .toBe('DOC Review 03/04/2026');
    });

    it('supports backend LocalDateTime, date-only, Date, and offset-bearing ISO values', () => {
      expect(SearchListsComponent.formatReviewStatusWithDate('OEFIA Review', '2026-11-09T14:20:07.123456'))
        .toBe('OEFIA Review 11/09/2026');
      expect(SearchListsComponent.formatReviewStatusWithDate('OEFIA Review', '2026-01-02'))
        .toBe('OEFIA Review 01/02/2026');
      expect(SearchListsComponent.formatReviewStatusWithDate('OEFIA Review', new Date(2026, 0, 2)))
        .toBe('OEFIA Review 01/02/2026');
      expect(SearchListsComponent.formatReviewStatusWithDate('OEFIA Review', '2026-01-02T00:30:00+14:00'))
        .toBe('OEFIA Review 01/02/2026');
    });

    it('validates leap years and returns status only for malformed or impossible dates', () => {
      expect(SearchListsComponent.formatReviewStatusWithDate('DOC Review', '2024-02-29'))
        .toBe('DOC Review 02/29/2024');
      ['not-a-date', '2025-02-29', '1900-02-29', '2026-01-02T25:00:00'].forEach(date => {
        expect(SearchListsComponent.formatReviewStatusWithDate('DOC Review', date)).toBe('DOC Review');
      });
    });

    it('returns status only for missing dates and an empty string for a missing status', () => {
      [null, undefined, ''].forEach(date => {
        expect(SearchListsComponent.formatReviewStatusWithDate('NCI Director Review', date))
          .toBe('NCI Director Review');
      });
      expect(SearchListsComponent.formatReviewStatusWithDate('', '2026-01-02')).toBe('');
      expect(SearchListsComponent.formatReviewStatusWithDate(null, '2026-01-02')).toBe('');
      expect(SearchListsComponent.formatReviewStatusWithDate(undefined, '2026-01-02')).toBe('');
    });

    it('renders escaped display text and combined filter text while sorting by raw status', () => {
      const column = (component.dtOptions.columns as any[])
        .find(candidate => candidate.title === 'Review status');
      const row: FundingSubmissionListGrantDto = { reviewStatusDate: new Date(2026, 0, 2) };
      const status = '<img src=x onerror=alert(1)>';

      expect(column.render(status, 'display', row)).toBe('&lt;img src=x onerror=alert(1)&gt; 01/02/2026');
      expect(column.render(status, 'display', row)).not.toContain('<img');
      expect(column.render(status, 'filter', row)).toBe(`${status} 01/02/2026`);
      expect(column.render(status, 'sort', row)).toBe(status);
      expect(column.render(status, 'type', row)).toBe(status);
      expect(column.render(status, 'unknown', row)).toBe(status);
    });

    it('retains the same Review status renderer in the NCI Director/Designee sliced columns', fakeAsync(() => {
      component.isNciDirector = true;
      spyOn(component.dtTrigger, 'next');
      component.ngAfterViewInit();

      const column = (component.dtOptions.columns as any[])
        .find(candidate => candidate.title === 'Review status');
      expect(column.render('NCI Director Review', 'display', {
        reviewStatusDate: new Date(2026, 0, 2)
      })).toBe('NCI Director Review 01/02/2026');
      tick(100);
    }));
  });

  describe('Two-Year Annual Funding R01 rendering (FS-2391)', () => {
    let render: (data: boolean, type: string, row: { annualFundingR01?: string | null }) => boolean | string;

    beforeEach(() => {
      component.ngAfterViewInit();
      const column = ((component as any).dtOptions.columns as any[])
        .find(candidate => candidate.title === '2Yr R01');
      expect(column.data).toBe('twoYearAnnualFundingR01Flag');
      render = column.render;
    });

    it('renders stored Yes and No from the raw value, and leaves null or blank empty', () => {
      expect(render(false, 'display', { annualFundingR01: 'Yes' })).toBe('Y');
      expect(render(true, 'display', { annualFundingR01: 'No' })).toBe('N');
      expect(render(false, 'display', { annualFundingR01: null })).toBe('');
      expect(render(true, 'display', { annualFundingR01: '' })).toBe('');
    });

    it('uses the legacy boolean only when the raw field is undefined', () => {
      expect(render(true, 'display', {})).toBe('Y');
      expect(render(false, 'display', {})).toBe('');
      expect(render(true, 'display', { annualFundingR01: undefined })).toBe('Y');
      expect(render(false, 'display', { annualFundingR01: undefined })).toBe('');
    });

    it('preserves the legacy boolean for DataTables sort, filter, and other render types', () => {
      expect(render(true, 'sort', { annualFundingR01: 'No' })).toBeTrue();
      expect(render(false, 'filter', { annualFundingR01: 'Yes' })).toBeFalse();
      expect(render(true, 'type', { annualFundingR01: null })).toBeTrue();
    });
  });

  describe('Abs/SS plain text rendering (FS-2027)', () => {
    it('renders plain Y or blank with no anchor markup for Abs and SS columns', () => {
      component.ngAfterViewInit();
      const columns = (component as any).dtOptions.columns;
      const absRender = columns[1].render as (data: boolean) => string;
      const ssRender = columns[2].render as (data: boolean) => string;

      expect(absRender(true)).toBe('Y');
      expect(absRender(false)).toBe('');
      expect(ssRender(true)).toBe('Y');
      expect(ssRender(false)).toBe('');
      expect(absRender(true)).not.toContain('<a');
      expect(ssRender(true)).not.toContain('<a');
    });
  });

  it('warns with the funding-submissions copy (not a "funding submissionss" copy-paste artifact)', () => {
    expect((component as any).unsavedChangesWarningMessage).toBe(
      'Are you sure you want to navigate away from funding submissions edits? All unsaved changes will be lost.'
    );
  });

  describe('list-name display', () => {
    it('replaces a code-valued route hint with the synchronously loaded detail name in the heading, confirmation, and Bulk Edit state', () => {
      TestBed.inject(ActivatedRoute).queryParams = of({ listId: '42', selectionDate: '9-MAY', from: 'lists' });
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
        listId: 42, listCode: '9-MAY', selectionDateName: 'May 19th Selection', grants: []
      } as any));

      component.ngOnInit();
      fixture.detectChanges();

      expect(component.selectionDate).toBe('May 19th Selection');
      expect(fixture.nativeElement.querySelector('h2')?.textContent?.trim()).toBe('May 19th Selection');
      component.selectedRows.set(100, { applId: 100 });
      const { host, viewRef } = renderRemoveGrantsWarningModal();
      expect(host.querySelector('.modal-body p')?.textContent?.trim())
        .toBe('Are you sure you want to remove 1 grant(s) from May 19th Selection?');
      viewRef.destroy();
      host.remove();

      component.onBulkEdit();

      expect(routerSpy.navigate).toHaveBeenCalledWith(['/funding-submissions/bulk-edit'], jasmine.objectContaining({
        state: jasmine.objectContaining({ listId: 42, selectionDate: 'May 19th Selection' })
      }));
    });

    it('shows the route hint until a delayed detail arrives, then keeps the accepted name against later hints', () => {
      const params$ = new Subject<any>();
      TestBed.inject(ActivatedRoute).queryParams = params$;
      const firstDetail$ = new Subject<any>();
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(firstDetail$);

      component.ngOnInit();
      params$.next({ listId: '42', selectionDate: 'May 19th Selection' });

      expect(component.selectionDate).toBe('May 19th Selection');

      firstDetail$.next({ listId: 42, listCode: '9-MAY', selectionDateName: 'May 19th Selection (Renamed)', grants: [] });
      firstDetail$.complete();
      expect(component.selectionDate).toBe('May 19th Selection (Renamed)');

      const secondDetail$ = new Subject<any>();
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(secondDetail$);
      params$.next({ listId: '42', selectionDate: '9-MAY' });

      expect(component.selectionDate).toBe('May 19th Selection (Renamed)');

      const otherDetail$ = new Subject<any>();
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(otherDetail$);
      params$.next({ listId: '43', selectionDate: 'June Selection' });

      expect(component.selectionDate).toBe('June Selection');
    });
  });

  describe('remove-grants confirmation modal copy (FS-2219)', () => {
    it('renders the exact interpolated count-and-list-name message', () => {
      component.selectionDate = '9-May 19th';
      component.selectedRows.set(100, {});
      component.selectedRows.set(101, {});
      component.selectedRows.set(102, {});

      const { host, viewRef } = renderRemoveGrantsWarningModal();

      expect(host.querySelector('.modal-body p')?.textContent?.trim())
        .toBe('Are you sure you want to remove 3 grant(s) from 9-May 19th?');

      viewRef.destroy();
      host.remove();
    });

    it('renders Yes/No labels and keeps the existing confirm/cancel handlers wired to those buttons', () => {
      const cancelSpy = spyOn(component, 'onCancelRemove');
      const confirmSpy = spyOn(component, 'onConfirmRemove');

      const { host, viewRef } = renderRemoveGrantsWarningModal();
      const buttons = Array.from(host.querySelectorAll('.modal-footer button')) as HTMLButtonElement[];

      expect(buttons.map(button => button.textContent?.trim())).toEqual(['No', 'Yes']);

      buttons[0].click();
      buttons[1].click();

      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy).toHaveBeenCalledTimes(1);

      viewRef.destroy();
      host.remove();
    });
  });

  describe('DOC grant removal validation (FS-2244)', () => {
    beforeEach(() => {
      component.selectedRows.set(100, {});
      component.selectedRows.set(101, {});
      (component as any).removeModalRef = modalRefSpy;
    });

    it('displays the exact FS-2244 warning with every blocked grant number when the response reports blocked grants', () => {
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(of({
        removedGrantNumbers: ['1R01CA200001-01'],
        blockedGrantNumbers: ['1R01CA200002-01', '1R01CA200003-01'],
        grantsRemoved: 1,
        grantsBlocked: 2
      } as any));

      component.onConfirmRemove();
      fixture.detectChanges();

      expect(component.blockedGrantNumbers).toEqual(['1R01CA200002-01', '1R01CA200003-01']);
      const warning = fixture.nativeElement.querySelector('.alert-warning');
      expect(warning?.textContent).toContain(
        'The following grants were added by OEFIA and cannot be removed. You should select "Do Not Pay" instead for these grants'
      );
      expect(warning?.textContent).toContain('1R01CA200002-01');
      expect(warning?.textContent).toContain('1R01CA200003-01');
    });

    it('displays no warning when every selected grant was removed', () => {
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(of({
        removedGrantNumbers: ['1R01CA200001-01', '1R01CA200002-01'],
        blockedGrantNumbers: [],
        grantsRemoved: 2,
        grantsBlocked: 0
      } as any));

      component.onConfirmRemove();
      fixture.detectChanges();

      expect(component.blockedGrantNumbers).toEqual([]);
      expect(fixture.nativeElement.querySelector('.alert-warning')).toBeNull();
    });

    it('clears selection, closes the modal, and refreshes the list on a mixed result', () => {
      component.removeGrantsErrorMessage = 'A Funding List must contain at least one grant.';
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(of({
        removedGrantNumbers: ['1R01CA200001-01'],
        blockedGrantNumbers: ['1R01CA200002-01'],
        grantsRemoved: 1,
        grantsBlocked: 1
      } as any));

      component.onConfirmRemove();

      expect(component.selectedRows.size).toBe(0);
      expect(component.removeGrantsErrorMessage).toBe('');
      expect(modalRefSpy.close).toHaveBeenCalled();
      expect(fundingSubmissionsServiceSpy.getListDetail).toHaveBeenCalled();
    });

    it('clears any prior blocked-grant warning when a new removal is initiated', () => {
      component.blockedGrantNumbers = ['1R01CA200002-01'];
      component.removeGrantsErrorMessage = 'A Funding List must contain at least one grant.';

      component.onRemoveSelected();

      expect(component.blockedGrantNumbers).toEqual([]);
      expect(component.removeGrantsErrorMessage).toBe('');
    });

    it('keeps the modal open and shows the plain-text 400 error when removal would empty the list', () => {
      const selectedRowsBefore = new Map(component.selectedRows);
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(
        throwError(() => new HttpErrorResponse({
          status: 400,
          error: 'A Funding List must contain at least one grant.'
        }))
      );

      component.onConfirmRemove();

      expect(component.removeGrantsErrorMessage).toBe('A Funding List must contain at least one grant.');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(modalRefSpy.dismiss).not.toHaveBeenCalled();
      expect(Array.from(component.selectedRows.entries())).toEqual(Array.from(selectedRowsBefore.entries()));
      expect(fundingSubmissionsServiceSpy.getListDetail).not.toHaveBeenCalled();
    });

    it('keeps the modal open and reports locked grant numbers without changing the selection', () => {
      const selectedRowsBefore = new Map(component.selectedRows);
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(
        throwError(() => new HttpErrorResponse({
          status: 409,
          error: {
            errorCode: '409',
            errorMessage: 'One or more selected grants are locked and cannot be changed.',
            additionalData: {
              reasonCode: 'GRANT_LOCKED',
              grants: [{ grantNumber: '1R01CA200002-01' }, { grantNumber: '1R01CA200003-01' }]
            }
          }
        }))
      );

      component.onConfirmRemove();

      expect(component.removeGrantsErrorMessage).toBe(
        'One or more selected grants are locked and cannot be changed. Affected grants: 1R01CA200002-01, 1R01CA200003-01.'
      );
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(modalRefSpy.dismiss).not.toHaveBeenCalled();
      expect(Array.from(component.selectedRows.entries())).toEqual(Array.from(selectedRowsBefore.entries()));
      expect(fundingSubmissionsServiceSpy.getListDetail).not.toHaveBeenCalled();
    });

    it('keeps the modal open and reports per-grant DOC review stages and grant numbers', () => {
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(
        throwError(() => new HttpErrorResponse({
          status: 409,
          error: {
            errorCode: '409',
            errorMessage: 'DOC grants in OEFIA Review or NCI Director Review are view-only.',
            additionalData: {
              reasonCode: 'DOC_STAGE_READ_ONLY',
              grants: [
                { grantNumber: '1R01CA200002-01', reviewStatusCode: 'OEFIAREVIEW' },
                { grantNumber: '1R01CA200003-01', reviewStatusCode: 'DIRECTORREVIEW' }
              ]
            }
          }
        }))
      );

      component.onConfirmRemove();

      expect(component.removeGrantsErrorMessage).toContain(
        'DOC grants in OEFIA Review or NCI Director Review are view-only.'
      );
      expect(component.removeGrantsErrorMessage).toContain('1R01CA200002-01');
      expect(component.removeGrantsErrorMessage).toContain('1R01CA200003-01');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(Array.from(component.selectedRows.keys())).toEqual([100, 101]);
      expect(fundingSubmissionsServiceSpy.getListDetail).not.toHaveBeenCalled();
    });

    it('uses a safe fallback for unknown or malformed 409 payloads', () => {
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(
        throwError(() => new HttpErrorResponse({
          status: 409,
          error: {
            errorMessage: 'private transport text',
            message: 'raw exception details',
            additionalData: { reasonCode: 'UNRECOGNIZED_REASON' }
          }
        }))
      );

      component.onConfirmRemove();

      expect(component.removeGrantsErrorMessage)
        .toBe('The selected grants could not be removed because their status changed. Refresh and try again.');
      expect(component.removeGrantsErrorMessage).not.toContain('private transport text');
      expect(component.removeGrantsErrorMessage).not.toContain('raw exception details');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(Array.from(component.selectedRows.keys())).toEqual([100, 101]);
      expect(fundingSubmissionsServiceSpy.getListDetail).not.toHaveBeenCalled();
    });

    it('clears the error message when the remove modal is cancelled', () => {
      component.removeGrantsErrorMessage = 'A Funding List must contain at least one grant.';

      component.onCancelRemove();

      expect(component.removeGrantsErrorMessage).toBe('');
      expect(modalRefSpy.dismiss).toHaveBeenCalled();
    });
  });

  describe('send-grants confirmation modal', () => {
    it('renders expected title, explanatory copy, and Cancel/Ok, proceed buttons', () => {
      const { host, viewRef } = renderSendGrantsInDraftWarningModal();

      expect(host.querySelector('.modal-title')?.textContent?.trim()).toBe('Send Grants to DOCs');
      expect(host.querySelector('.modal-body')?.textContent).toContain('Clicking yes will send all grants currently in Draft status');
      expect(host.querySelector('.modal-body')?.textContent).toContain('Are you sure you want to Continue?');

      const buttons = Array.from(host.querySelectorAll('.modal-footer button')) as HTMLButtonElement[];
      expect(buttons.map(button => button.textContent?.trim())).toEqual(['Cancel', 'Ok, proceed']);

      viewRef.destroy();
      host.remove();
    });

    it('click handlers are wired: Cancel calls cancel and Ok, proceed calls confirm', () => {
      const cancelSpy = spyOn(component, 'onCancelSendGrantsInDraft');
      const confirmSpy = spyOn(component, 'onConfirmSendGrantsInDraft');
      const { host, viewRef } = renderSendGrantsInDraftWarningModal();

      const buttons = Array.from(host.querySelectorAll('.modal-footer button')) as HTMLButtonElement[];
      buttons[0].click();
      buttons[1].click();

      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy).toHaveBeenCalledTimes(1);

      viewRef.destroy();
      host.remove();
    });

    it('onSendGrantsInDraftClick() opens the send-grants confirmation modal when there are no unsaved edits', () => {
      component.onSendGrantsInDraftClick();

      expect(modalServiceSpy.open).toHaveBeenCalledWith((component as any).sendGrantsInDraftWarningModalRef, { centered: true });
    });

    it('onConfirmSendGrantsInDraft() calls API and closes modal on success', () => {
      (component as any).sendGrantsInDraftModalRef = modalRefSpy;

      component.onConfirmSendGrantsInDraft();

      const fundingSvc = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      expect(fundingSvc.sendListToDocsForReview).toHaveBeenCalledWith(component.listId);
      expect(modalRefSpy.close).toHaveBeenCalled();
      expect(component.sendGrantsToDocsSuccessMessage).toBe('Success! The list has been sent to the assigned DOC contacts for review.');
    });

    it('onConfirmSendGrantsByDoc() calls sendListToNciDirectorForReview with selected docNonIds', () => {
      (component as any).sendGrantsByDocModalRef = modalRefSpy;
      component.sendByDocDocs = [
        { doc: 'DCB', count: 2, selected: true, docNonIds: [111] },
        { doc: 'DCP', count: 2, selected: false, docNonIds: [222] },
        { doc: 'DCEG', count: 1, selected: true, docNonIds: [333] }
      ];

      component.onConfirmSendGrantsByDoc();

      expect(fundingSubmissionsServiceSpy.sendListToNciDirectorForReview)
        .toHaveBeenCalledWith({ docNonIds: [111, 333] }, component.listId);
      expect(fundingSubmissionsServiceSpy.sendListToDocsForReview).not.toHaveBeenCalled();
      expect(modalRefSpy.close).toHaveBeenCalled();
    });

    it('shows Send Grants to OEFIA when at least one caller DOC is in DOC Review', () => {
      component.docFundingListCor = true;
      (component as any).cachedGrants = [
        { applId: 1, reviewStatusCode: 'OEFIAREVIEW', reviewStatus: 'OEFIA Review' },
        { applId: 2, reviewStatusCode: 'DOCREVIEW', reviewStatus: 'DOC Review' }
      ];

      fixture.detectChanges();

      const button = Array.from(fixture.nativeElement.querySelectorAll('button'))
        .find((element: HTMLButtonElement) => element.textContent.includes('Send Grants to OEFIA'));
      expect(button).toBeTruthy();
    });

    it('hides Send Grants to OEFIA when no caller DOC is in DOC Review', () => {
      component.docFundingListCor = true;
      (component as any).cachedGrants = [
        { applId: 1, reviewStatusCode: 'OEFIAREVIEW', reviewStatus: 'OEFIA Review' }
      ];

      fixture.detectChanges();

      const button = Array.from(fixture.nativeElement.querySelectorAll('button'))
        .find((element: HTMLButtonElement) => element.textContent.includes('Send Grants to OEFIA'));
      expect(button).toBeUndefined();
    });

    it('opens the distinct Send Grants to OEFIA modal with the required copy and Cancel/OK actions', () => {
      component.docFundingListCor = true;
      component.onSendGrantsToOefiaClick();

      expect(modalServiceSpy.open).toHaveBeenCalledWith(
        (component as any).sendGrantsToOefiaModalTemplate,
        { centered: true }
      );
      expect(modalServiceSpy.open).not.toHaveBeenCalledWith(
        (component as any).sendGrantsInDraftWarningModalRef,
        jasmine.anything()
      );

      const { host, viewRef } = renderSendGrantsToOefiaModal();
      expect(host.querySelector('.modal-title')?.textContent?.trim()).toBe('Send Grants to OEFIA');
      expect(host.querySelector('.modal-body')?.textContent?.trim())
        .toBe('Clicking Yes will send all grants assigned to your DOC in this list to OEFIA for review. Are you sure you want to continue?');
      const buttons = Array.from(host.querySelectorAll('.modal-footer button')) as HTMLButtonElement[];
      expect(buttons.map(button => button.textContent.trim())).toEqual(['Cancel', 'OK']);
      buttons[0].click();
      expect(modalRefSpy.dismiss).toHaveBeenCalled();
      expect(fundingSubmissionsServiceSpy.sendListToOefiaForReview).not.toHaveBeenCalled();

      viewRef.destroy();
      host.remove();
    });

    it('sends to OEFIA and displays the required success message only after success', () => {
      const response = new Subject<number>();
      fundingSubmissionsServiceSpy.sendListToOefiaForReview.and.returnValue(response);
      (component as any).sendGrantsToOefiaModalRef = modalRefSpy;

      component.onConfirmSendGrantsToOefia();

      expect(fundingSubmissionsServiceSpy.sendListToOefiaForReview).toHaveBeenCalledWith(component.listId);
      expect(fundingSubmissionsServiceSpy.sendListToDocsForReview).not.toHaveBeenCalled();
      expect(modalRefSpy.close).toHaveBeenCalled();
      expect(component.sendGrantsToOefiaSuccess).toBeFalse();
      expect(component.sendGrantsToOefiaErrorMessage).toBe('');
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.alert-success')).toBeNull();
      expect(fixture.nativeElement.querySelector('a[href="mailto:NCIOEFIAAnalysts-l@mail.nih.gov"]')).toBeNull();

      response.next(1);
      expect(component.sendGrantsToOefiaSuccess).toBeTrue();
      expect(fundingSubmissionsServiceSpy.getListDetail).toHaveBeenCalledWith(component.listId);
      fixture.detectChanges();
      const successAlert = fixture.nativeElement.querySelector('.alert-success') as HTMLElement;
      expect(successAlert).not.toBeNull();
      expect(successAlert.textContent.replace(/\s+/g, ' ').trim())
        .toBe('Success! The list has been successfully sent to OEFIA. An email notification will be sent to the OEFIA analysts to review the list. If any updates will be needed to your list, contact the NCI OEFIA Analysts <NCIOEFIAAnalysts-l@mail.nih.gov>');
      const links = successAlert.querySelectorAll('a[href="mailto:NCIOEFIAAnalysts-l@mail.nih.gov"]');
      expect(links.length).toBe(1);
      expect(links[0].textContent).toBe('NCIOEFIAAnalysts-l@mail.nih.gov');
    });

    [403, 409].forEach(status => {
      it(`shows an error and never success when the OEFIA send returns ${status}`, () => {
        fundingSubmissionsServiceSpy.sendListToOefiaForReview.and.returnValue(
          throwError(() => ({ status }))
        );

        component.onConfirmSendGrantsToOefia();

        expect(component.sendGrantsToOefiaErrorMessage)
          .toBe('Something unexpected has happened, please contact tech support at tech-support@example.test');
        expect(component.sendGrantsToOefiaSuccess).toBeFalse();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.alert-success')).toBeNull();
        const errorBanners = Array.from(fixture.nativeElement.querySelectorAll('.alert-danger'))
          .map((element: HTMLElement) => element.textContent?.trim());
        expect(errorBanners).toContain(component.sendGrantsToOefiaErrorMessage);
      });
    });

    it('prevents duplicate OEFIA submissions while the request is in progress', () => {
      const response = new Subject<number>();
      fundingSubmissionsServiceSpy.sendListToOefiaForReview.and.returnValue(response);

      component.onConfirmSendGrantsToOefia();
      component.onConfirmSendGrantsToOefia();

      expect(fundingSubmissionsServiceSpy.sendListToOefiaForReview).toHaveBeenCalledTimes(1);
      expect(component.isSendGrantsToOefiaInProgress).toBeTrue();
      response.complete();
      expect(component.isSendGrantsToOefiaInProgress).toBeFalse();
    });
  });

  describe('when a detail row has unsaved edits', () => {
    beforeEach(() => {
      (component as any).detailComponentsByApplId.set(100, fakeDetailComponentRef(true));
    });

    it('Back to Lists: opens the warning modal instead of navigating immediately', () => {
      component.onBackToListClick();
      expect(modalServiceSpy.open).toHaveBeenCalled();
      expect(routerSpy.navigate).not.toHaveBeenCalled();
    });

    it('Send Grants in Draft: the guard blocks opening the send-to-DOCs modal until confirmed', () => {
      component.onSendGrantsInDraftClick();
      expect(modalServiceSpy.open).toHaveBeenCalled();
    });

    it('Bulk Edit: is guarded and does not navigate until confirmed', () => {
      component.selectedRows.set(100, { applId: 100 });
      component.onBulkEditClick();
      expect(modalServiceSpy.open).toHaveBeenCalled();
      expect(routerSpy.navigate).not.toHaveBeenCalled();
    });

    it('Add Grants to List: is guarded and does not navigate until confirmed', () => {
      component.onAddGrantsToListClick();
      expect(modalServiceSpy.open).toHaveBeenCalled();
      expect(routerSpy.navigate).not.toHaveBeenCalled();
    });

    it('Remove Selected Grants: is guarded and does not open the remove-confirmation modal until confirmed', () => {
      component.selectedRows.set(100, {});
      component.onRemoveSelectedClick();
      expect(modalServiceSpy.open).toHaveBeenCalledTimes(1);
    });

    it('Reset Table: is guarded and does not reset until confirmed', () => {
      const resetSpy = spyOn(component, 'resetTable');

      component.onResetTableClick();

      expect(modalServiceSpy.open).toHaveBeenCalled();
      expect(resetSpy).not.toHaveBeenCalled();
    });

    it('canDeactivate(): blocks route navigation and opens the warning modal', () => {
      const result = component.canDeactivate();
      expect(result).not.toBe(true);
      (result as any).subscribe(() => {
        // not resolved yet — no decision made
      });
      expect(modalServiceSpy.open).toHaveBeenCalled();
    });

    it('onConfirmUnsavedWarning(): discards unsaved edits and completes the original guarded action', () => {
      const detailRef = (component as any).detailComponentsByApplId.get(100);
      component.onBackToListClick();
      expect(modalServiceSpy.open).toHaveBeenCalled();

      component.onConfirmUnsavedWarning();

      expect(detailRef.instance.forceDiscardAndClose).toHaveBeenCalled();
      expect(routerSpy.navigate).toHaveBeenCalledWith([component.backRoute]);
      expect(modalRefSpy.close).toHaveBeenCalled();
    });

    it('onCancelUnsavedWarning(): retains edits and does NOT perform the original action', () => {
      const detailRef = (component as any).detailComponentsByApplId.get(100);
      component.onBackToListClick();
      expect(modalServiceSpy.open).toHaveBeenCalled();

      component.onCancelUnsavedWarning();

      expect(detailRef.instance.forceDiscardAndClose).not.toHaveBeenCalled();
      expect(routerSpy.navigate).not.toHaveBeenCalled();
      expect(modalRefSpy.dismiss).toHaveBeenCalled();
    });

    it('Reset Table: cancel keeps editing state and does not run reset action', () => {
      const detailRef = (component as any).detailComponentsByApplId.get(100);
      const resetSpy = spyOn(component, 'resetTable');

      component.onResetTableClick();
      component.onCancelUnsavedWarning();

      expect(detailRef.instance.forceDiscardAndClose).not.toHaveBeenCalled();
      expect(resetSpy).not.toHaveBeenCalled();
      expect(modalRefSpy.dismiss).toHaveBeenCalled();
    });

    it('Reset Table: confirm discards edits and runs reset action', () => {
      const detailRef = (component as any).detailComponentsByApplId.get(100);
      const resetSpy = spyOn(component, 'resetTable');

      component.onResetTableClick();
      component.onConfirmUnsavedWarning();

      expect(detailRef.instance.forceDiscardAndClose).toHaveBeenCalled();
      expect(resetSpy).toHaveBeenCalledTimes(1);
      expect(modalRefSpy.close).toHaveBeenCalled();
    });

    it('canDeactivate(): confirming the warning resolves the observable with true (allow navigation)', (done) => {
      const result = component.canDeactivate();
      (result as any).subscribe((allow: boolean) => {
        expect(allow).toBeTrue();
        done();
      });
      component.onConfirmUnsavedWarning();
    });

    it('canDeactivate(): cancelling the warning resolves the observable with false (block navigation)', (done) => {
      const result = component.canDeactivate();
      (result as any).subscribe((allow: boolean) => {
        expect(allow).toBeFalse();
        done();
      });
      component.onCancelUnsavedWarning();
    });

    it('respects consumeChildLeavePromptSuppression() as a one-shot bypass for canDeactivate()', () => {
      (component as any).detailComponentsByApplId.set(100, fakeDetailComponentRef(true, { suppressLeavePrompt: true }));
      const result = component.canDeactivate();
      expect(result).toBe(true);
      expect(modalServiceSpy.open).not.toHaveBeenCalled();
    });

    it('ignores rows whose save is currently in progress when computing hasUnsavedDetailEdits()', () => {
      (component as any).detailComponentsByApplId.clear();
      (component as any).detailComponentsByApplId.set(100, fakeDetailComponentRef(true, { saveInProgress: true }));

      component.onBackToListClick();

      expect(modalServiceSpy.open).not.toHaveBeenCalled();
      expect(routerSpy.navigate).toHaveBeenCalledWith([component.backRoute]);
    });

    it('global side-nav paylist href navigation is guarded and opens the warning modal', () => {
      const anchor = document.createElement('a');
      anchor.href = '/paylist/#side-nav-paylists';

      const action = (component as any).buildGlobalAnchorNavigationAction(anchor);

      expect(action).toEqual(jasmine.any(Function));
      expect(modalServiceSpy.open).not.toHaveBeenCalled();

      const fakeEvent = {
        defaultPrevented: false,
        button: 0,
        metaKey: false,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        target: anchor,
        preventDefault: jasmine.createSpy('preventDefault'),
        stopPropagation: jasmine.createSpy('stopPropagation'),
        stopImmediatePropagation: jasmine.createSpy('stopImmediatePropagation')
      } as any;

      (component as any).handleGlobalAnchorNavigationIntent(fakeEvent);

      expect(fakeEvent.preventDefault).toHaveBeenCalled();
      expect(modalServiceSpy.open).toHaveBeenCalled();
    });

    it('does not globally guard routerLink anchors', () => {
      const anchor = document.createElement('a');
      anchor.href = '/funding-submissions/lists';
      anchor.setAttribute('routerLink', '/funding-submissions/lists');

      const action = (component as any).buildGlobalAnchorNavigationAction(anchor);

      expect(action).toBeNull();
    });

    it('does not globally guard same-page hash-only anchors', () => {
      const anchor = document.createElement('a');
      anchor.href = window.location.pathname + window.location.search + '#nav-collapse-paylist';

      const action = (component as any).buildGlobalAnchorNavigationAction(anchor);

      expect(action).toBeNull();
    });
  });

  describe('when no detail row has unsaved edits', () => {
    it('Back to Lists: navigates immediately without opening the warning modal', () => {
      component.onBackToListClick();
      expect(modalServiceSpy.open).not.toHaveBeenCalled();
      expect(routerSpy.navigate).toHaveBeenCalledWith([component.backRoute]);
    });

    it('canDeactivate(): allows navigation immediately (returns true)', () => {
      expect(component.canDeactivate()).toBe(true);
      expect(modalServiceSpy.open).not.toHaveBeenCalled();
    });

    it('onBulkEdit() preserves `from=lists` in Bulk Edit navigation URL and state', () => {
      (component as any).fromRoute = 'lists';
      component.listId = 123;
      component.selectionDate = 'SEL-1';
      component.selectedRows.set(100, { applId: 100 });

      component.onBulkEdit();

      expect(routerSpy.navigate).toHaveBeenCalledWith(
        ['/funding-submissions/bulk-edit'],
        jasmine.objectContaining({
          queryParams: { from: 'lists' },
          state: jasmine.objectContaining({ from: 'lists', listId: 123, selectionDate: 'SEL-1' })
        })
      );
    });

    it('DOC role: allows clicking Bulk Edit but rejects a selected grant in Draft', () => {
      component.docFundingListCor = true;
      component.listStatus = 'Draft';
      component.currentReviewStatus = 'Draft';
      component.selectedRows.set(100, { applId: 100, reviewStatusCode: 'DRAFT' });

      expect(component.canBulkEditByStatus).toBeFalse();
      expect(component.canBulkEdit).toBeTrue();
      expect(component.canRemoveSelectedGrants).toBeTrue();
    });

    it('DOC role: enables Bulk Edit for a selected grant in DOC Review', () => {
      component.docFundingListCor = true;
      component.listStatus = 'DOC Review';
      component.currentReviewStatus = 'DOC Review';
      component.selectedRows.set(100, { applId: 100, reviewStatusCode: 'DOCREVIEW' });

      expect(component.canBulkEditByStatus).toBeTrue();
      expect(component.canBulkEdit).toBeTrue();
      expect(component.canRemoveSelectedGrants).toBeTrue();
    });

    it('DOC role: allows clicking Bulk Edit but disables Remove for a selected grant in OEFIA Review', () => {
      component.docFundingListCor = true;
      component.listStatus = 'OEFIA Review';
      component.currentReviewStatus = 'OEFIA Review';
      component.selectedRows.set(100, { applId: 100, reviewStatusCode: 'OEFIAREVIEW' });

      expect(component.canBulkEditByStatus).toBeFalse();
      expect(component.canBulkEdit).toBeTrue();
      expect(component.canRemoveSelectedGrants).toBeFalse();
    });

    it('DOC role: allows clicking Bulk Edit but disables Remove for a selected grant in NCI Director Review', () => {
      component.docFundingListCor = true;
      component.listStatus = 'NCI Director Review';
      component.currentReviewStatus = 'NCI Director Review';
      component.selectedRows.set(100, { applId: 100, reviewStatusCode: 'DIRECTORREVIEW' });

      expect(component.canBulkEditByStatus).toBeFalse();
      expect(component.canBulkEdit).toBeTrue();
      expect(component.canRemoveSelectedGrants).toBeFalse();
      expect(component.bulkEditTooltipMessage)
        .toBe('Select at least one grant to bulk edit.');
    });

    it('DOC role: disables Bulk Edit without selected rows in Draft', () => {
      component.docFundingListCor = true;
      component.listStatus = 'Draft';
      component.currentReviewStatus = 'Draft';

      expect(component.canBulkEditByStatus).toBeTrue();
      expect(component.canBulkEdit).toBeFalse();
      expect(component.bulkEditTooltipMessage).toBe('Select at least one grant to bulk edit.');
    });

    it('OEFIA users are not restricted by DOC-stage Bulk Edit and Remove rules', () => {
      component.docFundingListCor = true;
      component.isOEFIACerifier = true;
      component.listStatus = 'OEFIA Review';
      component.currentReviewStatus = 'OEFIA Review';
      component.selectedRows.set(100, { applId: 100, reviewStatusCode: 'OEFIAREVIEW' });

      expect(component.canBulkEdit).toBeTrue();
      expect(component.canRemoveSelectedGrants).toBeTrue();
    });

    it('disables Add Grants only when every caller grant has advanced beyond DOC Review', () => {
      component.docFundingListCor = true;
      (component as any).cachedGrants = [
        { applId: 1, reviewStatusCode: 'OEFIAREVIEW' },
        { applId: 2, reviewStatusCode: 'DIRECTORREVIEW' }
      ];
      expect(component.canAddGrantsToList).toBeFalse();

      (component as any).cachedGrants.push({ applId: 3, reviewStatusCode: 'DOCREVIEW' });
      expect(component.canAddGrantsToList).toBeTrue();

      component.isOEFIACerifier = true;
      expect(component.canAddGrantsToList).toBeTrue();
    });
  });

  describe('Bulk Edit grant eligibility', () => {
    const errorMessage = (grantNumbers: string) => `The following grant application(s) ${grantNumbers} are not eligible for bulk edit. Please remove these grants from your selection and click the "Bulk Edit" button again.`;

    for (const decision of ['Approve', 'Hold', 'Rejected']) {
      it(`rejects an OEFIA selection with NCI decision ${decision} before prompting to discard edits`, () => {
        component.isOEFIACerifier = true;
        component.selectedRows.set(100, { applId: 100, grantNumber: '1R01CA100000-01', nciDecision: decision });
        (component as any).detailComponentsByApplId.set(100, fakeDetailComponentRef(true));

        component.onBulkEditClick();

        expect(component.bulkEditErrorMessage).toBe(errorMessage('1R01CA100000-01'));
        expect(routerSpy.navigate).not.toHaveBeenCalled();
        expect(modalServiceSpy.open).not.toHaveBeenCalled();
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain(component.bulkEditErrorMessage);
      });
    }

    for (const statusCode of ['DRAFT', 'OEFIAREVIEW', 'DIRECTORREVIEW', 'UNKNOWN', '']) {
      it(`rejects a DOC grant with status ${statusCode || 'missing'} even when the list is in DOC Review`, () => {
        component.docFundingListCor = true;
        component.listStatus = 'DOC Review';
        component.selectedRows.set(100, { applId: 100, grantNumber: '1R01CA100000-01', reviewStatusCode: statusCode });
        component.onBulkEdit();
        expect(component.bulkEditErrorMessage).toBe(errorMessage('1R01CA100000-01'));
        expect(routerSpy.navigate).not.toHaveBeenCalled();
      });
    }

    it('uses refreshed grant data, names only ineligible grants, and clears the error after deselection', () => {
      component.isOEFIACerifier = true;
      component.selectedRows.set(100, { applId: 100, grantNumber: 'ELIGIBLE' });
      component.selectedRows.set(101, { applId: 101, grantNumber: 'DECIDED-1' });
      component.selectedRows.set(102, { applId: 102, grantNumber: 'DECIDED-2' });
      (component as any).cachedGrants = [
        { applId: 101, grantNumber: 'DECIDED-1', nciDecision: 'Hold' },
        { applId: 102, grantNumber: 'DECIDED-2', nciDecision: 'Approve' }
      ];
      component.onBulkEdit();
      expect(component.bulkEditErrorMessage).toBe(errorMessage('DECIDED-1, DECIDED-2'));
      expect(routerSpy.navigate).not.toHaveBeenCalled();
      expect(component.selectedRows.size).toBe(3);

      component.selectedRows.delete(101);
      component.selectedRows.delete(102);
      component.onBulkEdit();
      expect(component.bulkEditErrorMessage).toBe('');
      expect(routerSpy.navigate).toHaveBeenCalled();
    });

    for (const reviewStatus of [{ reviewStatusCode: 'DOCREVIEW' }, { reviewStatus: 'Under DOC Review' }]) {
      it(`permits DOC Review grants using ${Object.keys(reviewStatus)[0]} regardless of the list status`, () => {
        component.docFundingListCor = true;
        component.listStatus = 'NCI Director Review';
        component.selectedRows.set(100, { applId: 100, ...reviewStatus });
        component.onBulkEdit();
        expect(component.bulkEditErrorMessage).toBe('');
        expect(routerSpy.navigate).toHaveBeenCalled();
      });
    }

    it('preserves the unsaved-change prompt for eligible selections', () => {
      component.isOEFIACerifier = true;
      component.selectedRows.set(100, { applId: 100 });
      (component as any).detailComponentsByApplId.set(100, fakeDetailComponentRef(true));
      component.onBulkEditClick();
      expect(component.bulkEditErrorMessage).toBe('');
      expect(modalServiceSpy.open).toHaveBeenCalled();
      expect(routerSpy.navigate).not.toHaveBeenCalled();
    });
  });

  // Prompt - Grant Detail Cancel Reverts to Read-Only (2026-08-25): GrantDetailComponent's
  // `close` output (chevron collapse) must still fully tear the row down; the new
  // `editModeExited` output (Cancel, either path) must be a no-op with respect to DOM teardown.
  // These handlers are extracted onto the component precisely so they're unit-testable without
  // going through the DataTables-driven `.toggle-details` click wiring (untestable in this spec
  // today, since ngAfterViewInit/DataTables init is deliberately skipped — see beforeEach above).
  describe('detail row output wiring (close vs. editModeExited)', () => {
    function fakeRow(shown: boolean) {
      return {
        child: {
          isShown: () => shown,
          hide: jasmine.createSpy('hide')
        }
      };
    }

    function fakeJq() {
      const jq: any = {
        removeClass: jasmine.createSpy('removeClass').and.callFake(() => jq),
        addClass: jasmine.createSpy('addClass').and.callFake(() => jq)
      };
      return jq;
    }

    it('handleDetailRowClose(): destroys the component, removes it from the map, and hides/collapses the row when shown', () => {
      const componentRef = { destroy: jasmine.createSpy('destroy') };
      const row = fakeRow(true);
      const tr = fakeJq();
      const toggleIcon = fakeJq();
      (component as any).detailComponentsByApplId.set(100, componentRef);

      (component as any).handleDetailRowClose(componentRef, 100, row, tr, toggleIcon);

      expect(componentRef.destroy).toHaveBeenCalled();
      expect((component as any).detailComponentsByApplId.has(100)).toBeFalse();
      expect(row.child.hide).toHaveBeenCalled();
      expect(tr.removeClass).toHaveBeenCalledWith('shown');
      expect(toggleIcon.removeClass).toHaveBeenCalledWith('fa-minus-circle');
      expect(toggleIcon.addClass).toHaveBeenCalledWith('fa-plus-circle');
    });

    it('handleDetailEditModeExited(): does not destroy the component, remove it from the map, or touch row/DOM teardown state', () => {
      const componentRef = { destroy: jasmine.createSpy('destroy') };
      const row = fakeRow(true);
      (component as any).detailComponentsByApplId.set(100, componentRef);

      (component as any).handleDetailEditModeExited();

      expect(componentRef.destroy).not.toHaveBeenCalled();
      expect((component as any).detailComponentsByApplId.has(100)).toBeTrue();
      expect(row.child.hide).not.toHaveBeenCalled();
    });
  });

  // Prompt - Grant Detail Save Refresh (List and Own Display) (2026-08-25): GrantDetailComponent's
  // `saved` output means "the row's underlying data object was just mutated in place" — DataTables
  // caches rendered <td> content and needs an explicit invalidate()+draw() to reflect it. This
  // handler must NOT tear down or collapse the detail row (contrast with handleDetailRowClose()).
  describe('detail row output wiring (saved)', () => {
    function fakeInvalidatingRow(shown: boolean) {
      const api = { draw: jasmine.createSpy('draw') };
      return {
        child: {
          isShown: () => shown,
          hide: jasmine.createSpy('hide')
        },
        invalidate: jasmine.createSpy('invalidate').and.returnValue(api),
        drawApi: api
      };
    }

    it('derives DOC priority ordering from the configured columns for both table layouts', fakeAsync(() => {
      expect((component as any).docPriorityOrder()).toEqual([[5, 'asc'], [19, 'asc']]);
      component.isNciDirector = true;
      component.ngAfterViewInit();
      expect((component as any).docPriorityOrder()).toEqual([[4, 'asc'], [18, 'asc']]);
      tick(100);
    }));

    it('handleDetailSaved(): calls row.invalidate().draw(false) for the correct row', () => {
      const row = fakeInvalidatingRow(true);

      (component as any).handleDetailSaved(row);

      expect(row.invalidate).toHaveBeenCalledTimes(1);
      expect(row.drawApi.draw).toHaveBeenCalledWith(false);
    });

    it('rebases open forms and redraws all server-renumbered priorities after a detail readback', fakeAsync(() => {
      component.listId = 42;
      component.dtOptions.columns = [{ data: 'doc' }, { data: 'docPriority' }];
      const grants = [
        { applId: 100, doc: 'DCB', docPriority: 1 },
        { applId: 200, doc: 'DCB', docPriority: 2 },
        { applId: 300, doc: 'DCB', docPriority: 1 },
        { applId: 400, doc: 'DCP', docPriority: 1 }
      ];
      (component as any).cachedGrants = grants;
      component.selectedRows.set(100, { ...grants[0] });
      const detailRef = {
        instance: {
          data: { ...grants[1] },
          formModel: { docPriority: '2', docNotes: 'Unsaved notes' },
          isEditMode: true,
          rebaseDocPriority(priority: number) {
            this.data.docPriority = priority;
            this.formModel.docPriority = String(priority);
          }
        },
        changeDetectorRef: { detectChanges: jasmine.createSpy('detectChanges') },
        destroy: jasmine.createSpy('destroy')
      };
      (component as any).detailComponentsByApplId.set(200, detailRef);
      const rowsApi = {
        every: jasmine.createSpy('every').and.callFake(callback => {
          grants.forEach(grant => callback.call({ data: () => grant }));
        }),
        invalidate: jasmine.createSpy('invalidate').and.callFake(() => rowsApi),
        draw: jasmine.createSpy('draw')
      };
      const order = jasmine.createSpy('order');
      component.dtElement = { dtInstance: Promise.resolve({ rows: () => rowsApi, order }) } as any;
      const detail = { grants: [
        { applId: 100, docPriority: 2 },
        { applId: 200, docPriority: 3 },
        { applId: 300, docPriority: 1 },
        { applId: 400, docPriority: 1 }
      ] };

      (component as any).priorityCoordinator.applyReadback(42, 300, detail, true);
      flushMicrotasks();

      expect(fundingSubmissionsServiceSpy.getListDetail).not.toHaveBeenCalled();
      expect(grants.map(grant => grant.docPriority)).toEqual([2, 3, 1, 1]);
      expect(component.selectedRows.get(100).docPriority).toBe(2);
      expect(detailRef.instance.data.docPriority).toBe(3);
      expect(detailRef.instance.formModel).toEqual({ docPriority: '3', docNotes: 'Unsaved notes' });
      expect(detailRef.instance.isEditMode).toBeTrue();
      expect(detailRef.destroy).not.toHaveBeenCalled();
      expect(order).toHaveBeenCalledWith([[0, 'asc'], [1, 'asc']]);
      expect(rowsApi.invalidate).toHaveBeenCalled();
      expect(rowsApi.draw).toHaveBeenCalledWith(false);
    }));

    it('does not apply a late priority readback to a different list', () => {
      component.listId = 42;
      component.docRecommendedTotal = 13579;
      const grant = { applId: 100, docPriority: 1 };
      (component as any).cachedGrants = [grant];
      component.listId = 43;

      expect(() => (component as any).priorityCoordinator.applyReadback(
        42, 100, { grants: [{ applId: 100, docPriority: 2 }], totalDocRecAmt: 86420 }, false
      )).toThrowError('The list changed before DOC priorities could be refreshed.');
      expect(grant.docPriority).toBe(1);
      expect(component.docRecommendedTotal).toBe(13579);
    });

    it('cancels an older metadata request and the current request on destroy', () => {
      const firstResponse = new Subject<any>();
      const secondResponse = new Subject<any>();
      fundingSubmissionsServiceSpy.getListDetail.and.returnValues(firstResponse, secondResponse);

      (component as any).loadListMeta();
      expect(firstResponse.observers.length).toBe(1);
      (component as any).loadListMeta();
      expect(firstResponse.observers.length).toBe(0);
      expect(secondResponse.observers.length).toBe(1);
      component.ngOnDestroy();
      expect(secondResponse.observers.length).toBe(0);
    });

    it('defers a pending metadata refresh until a detail write is reconciled', () => {
      component.listId = 42;
      const response = new Subject<any>();
      fundingSubmissionsServiceSpy.getListDetail.and.returnValues(response, of({ grants: [] }));
      (component as any).loadListMeta();
      expect(response.observers.length).toBe(1);

      const coordinator = (component as any).priorityCoordinator;
      expect(coordinator.beginWrite(42, 100)).toBeTrue();

      expect(response.observers.length).toBe(0);
      expect(fundingSubmissionsServiceSpy.getListDetail).toHaveBeenCalledTimes(1);
      coordinator.finishWrite(42, 100);
      expect(fundingSubmissionsServiceSpy.getListDetail).toHaveBeenCalledTimes(2);
    });

    it('keeps a saved row visible without issuing a second priority readback', () => {
      const row = fakeInvalidatingRow(true);

      (component as any).handleDetailSaved(row);

      expect(row.drawApi.draw).toHaveBeenCalledWith(false);
      expect(row.child.hide).not.toHaveBeenCalled();
      expect(fundingSubmissionsServiceSpy.getListDetail).not.toHaveBeenCalled();
    });

    it('reloads remaining server-renumbered grants only after removal succeeds', fakeAsync(() => {
      component.listId = 42;
      const grants = [1, 2, 3, 4, 5].map(priority => ({
        applId: priority * 100, doc: 'DCB', docPriority: priority
      }));
      (component as any).cachedGrants = grants;
      component.selectedRows.set(200, grants[1]);
      const response = new Subject<any>();
      fundingSubmissionsServiceSpy.removeGrantsFromList.and.returnValue(response);
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({ grants: [
        { applId: 100, doc: 'DCB', docPriority: 1 },
        { applId: 300, doc: 'DCB', docPriority: 2 },
        { applId: 400, doc: 'DCB', docPriority: 3 },
        { applId: 500, doc: 'DCB', docPriority: 4 }
      ] }));
      const callback = jasmine.createSpy('callback');
      const reload = jasmine.createSpy('reload').and.callFake(() => component.ajaxCall(component, {}, callback));
      const order = jasmine.createSpy('order');
      component.dtOptions.columns = [{ data: 'doc' }, { data: 'docPriority' }];
      component.dtElement = { dtInstance: Promise.resolve({ ajax: { reload }, order }) } as any;

      component.onConfirmRemove();

      expect(fundingSubmissionsServiceSpy.removeGrantsFromList).toHaveBeenCalledWith(42, [200]);
      expect(fundingSubmissionsServiceSpy.getListDetail).not.toHaveBeenCalled();
      response.next({ grantsRemoved: 1 });
      response.complete();
      flushMicrotasks();

      expect(fundingSubmissionsServiceSpy.getListDetail).toHaveBeenCalledWith(42);
      expect(reload).toHaveBeenCalled();
      const displayedGrants = callback.calls.mostRecent().args[0].data;
      expect(displayedGrants.map(grant => grant.applId)).toEqual([100, 300, 400, 500]);
      expect(displayedGrants.map(grant => grant.docPriority)).toEqual([1, 2, 3, 4]);
      expect(order).toHaveBeenCalledWith([[0, 'asc'], [1, 'asc']]);
      expect(component.selectedRows.size).toBe(0);
    }));

    it('handleDetailSaved(): does NOT tear down or collapse the detail row', () => {
      const componentRef = { destroy: jasmine.createSpy('destroy') };
      const row = fakeInvalidatingRow(true);
      (component as any).detailComponentsByApplId.set(100, componentRef);

      (component as any).handleDetailSaved(row);

      expect(componentRef.destroy).not.toHaveBeenCalled();
      expect((component as any).detailComponentsByApplId.has(100)).toBeTrue();
      expect(row.child.hide).not.toHaveBeenCalled();
    });

    it('resetTable(): tears down expanded detail components and clears tracking map', () => {
      const componentRef = { destroy: jasmine.createSpy('destroy') };
      (component as any).detailComponentsByApplId.set(100, componentRef);

      component.resetTable();

      expect(componentRef.destroy).toHaveBeenCalled();
      expect((component as any).detailComponentsByApplId.size).toBe(0);
    });
  });

  // Prompt - Display NAME for DOC-NCI Selection and Annual-MYF (2026-08-25): the main grid's
  // DOC/NCI Sel and Annual or MYF columns must display the NAME-valued fields, not the CODE
  // fields used elsewhere for edit-dropdown pre-selection/save payload.
  describe('DOC/NCI Selection & Annual/MYF CODE-vs-NAME fix (2026-08-25)', () => {
    it('DOC/NCI Sel column binds to the NAME field (docNciSelectionName), not the CODE field', () => {
      const column = (component.dtOptions.columns as any[]).find(col => col.title === 'DOC/NCI Sel');
      expect(column.data).toBe('docNciSelectionName');
    });

    describe('List View Institution and Project Title columns (FS-2325)', () => {
      it('places Institution and Project Title after PI with blank-safe bindings', () => {
        const columns = component.dtOptions.columns as any[];
        const titles = columns.map(column => column.title);
        const piIndex = titles.indexOf('PI');
        expect(titles.slice(piIndex, piIndex + 4)).toEqual(['PI', 'Institution', 'Project Title', 'IMPAC II Status']);
        expect(columns[piIndex + 1].data).toBe('institution');
        expect(columns[piIndex + 1].defaultContent).toBe('');
        expect(columns[piIndex + 2].data).toBe('projectTitle');
        expect(columns[piIndex + 2].defaultContent).toBe('');
      });

      it('preserves the logical DOC/NCI Sel sort column after the inserted columns', () => {
        expect(component.dtOptions.order).toEqual([[19, 'desc']]);
      });
    });

    it('Annual or MYF column binds to the NAME field (annualOrMyfName), not the CODE field', () => {
      const column = (component.dtOptions.columns as any[]).find(col => col.title === 'Annual or MYF');
      expect(column.data).toBe('annualOrMyfName');
    });
  });

  // Display CODE vs NAME Reconciliation (2026-08-25): the "Grants in this List" grid's IMPAC II
  // Status column previously displayed impacStatus's raw opaque groupCode (e.g. "PA", "SR")
  // verbatim; it must now bind to the additive impacStatusDescrip field instead, matching every
  // other grid in sm_fs that shows an IMPAC II Status column.
  describe('IMPAC II Status CODE-vs-NAME fix (2026-08-25)', () => {
    it('IMPAC II Status column binds to the description field (impacStatusDescrip), not the raw code field', () => {
      const column = (component.dtOptions.columns as any[]).find(col => col.title === 'IMPAC II Status');
      expect(column.data).toBe('impacStatusDescrip');
    });
  });

  describe('horizontal drag-scroll Select2 clickability (FS-2262)', () => {
    function bindDragScrollFixture() {
      const host = document.createElement('div');
      const scrollBody = document.createElement('div');
      scrollBody.className = 'dataTables_scrollBody';
      host.appendChild(scrollBody);
      document.body.appendChild(host);

      (host as any).setPointerCapture = jasmine.createSpy('setPointerCapture');
      (host as any).hasPointerCapture = jasmine.createSpy('hasPointerCapture').and.returnValue(true);
      (host as any).releasePointerCapture = jasmine.createSpy('releasePointerCapture');

      const dt = {
        table: () => ({
          container: () => host
        })
      };
      (component as any).bindHorizontalDragScroll(dt);

      return { host, scrollBody };
    }

    function pointerDown(target: HTMLElement, pointerType = 'mouse'): PointerEvent {
      const event = new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerId: 9,
        pointerType,
        button: 0,
        clientX: 120
      });
      spyOn(event, 'preventDefault').and.callThrough();
      target.dispatchEvent(event);
      return event;
    }

    afterEach(() => {
      (component as any).unbindHorizontalDragScroll();
    });

    it('leaves the native scrollbar and outer container free of pointer capture', () => {
      const { host, scrollBody } = bindDragScrollFixture();

      [scrollBody, host].forEach(target => {
        const event = pointerDown(target);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(scrollBody.classList.contains('dragging')).toBeFalse();
        expect((host as any).setPointerCapture).not.toHaveBeenCalled();
      });

      host.remove();
    });

    it('does not capture gestures inside expanded grant details', () => {
      const { host, scrollBody } = bindDragScrollFixture();
      const detail = document.createElement('div');
      detail.className = 'detail-row-sticky';
      const detailCell = document.createElement('td');
      detail.appendChild(detailCell);
      scrollBody.appendChild(detail);

      [detail, detailCell].forEach(target => {
        const event = pointerDown(target);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(scrollBody.classList.contains('dragging')).toBeFalse();
        expect((host as any).setPointerCapture).not.toHaveBeenCalled();
      });

      host.remove();
    });

    it('preserves native touch and pen scrolling on table content', () => {
      const { host, scrollBody } = bindDragScrollFixture();
      const tableCell = document.createElement('td');
      scrollBody.appendChild(tableCell);

      ['touch', 'pen'].forEach(pointerType => {
        const event = pointerDown(tableCell, pointerType);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(scrollBody.classList.contains('dragging')).toBeFalse();
        expect((host as any).setPointerCapture).not.toHaveBeenCalled();
      });

      host.remove();
    });

    it('ignores pointer-down on rendered Select2 elements instead of starting drag-scroll', () => {
      const { host, scrollBody } = bindDragScrollFixture();
      const select2 = document.createElement('span');
      select2.className = 'select2 select2-container';
      const selection = document.createElement('span');
      selection.className = 'select2-selection';
      const rendered = document.createElement('span');
      rendered.className = 'select2-selection__rendered';
      const arrow = document.createElement('span');
      arrow.className = 'select2-selection__arrow';
      selection.appendChild(rendered);
      selection.appendChild(arrow);
      select2.appendChild(selection);
      scrollBody.appendChild(select2);

      [select2, selection, rendered, arrow].forEach(target => {
        (host as any).setPointerCapture.calls.reset();
        const event = pointerDown(target);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(scrollBody.classList.contains('dragging')).toBeFalse();
        expect((host as any).setPointerCapture).not.toHaveBeenCalled();
      });

      host.remove();
    });

    it('still starts horizontal drag-scroll from a non-interactive table area', () => {
      const { host, scrollBody } = bindDragScrollFixture();
      const tableCell = document.createElement('td');
      scrollBody.appendChild(tableCell);

      const event = pointerDown(tableCell);

      expect(event.preventDefault).toHaveBeenCalled();
      expect(scrollBody.classList.contains('dragging')).toBeTrue();
      expect((host as any).setPointerCapture).toHaveBeenCalledWith(9);

      host.remove();
    });

    it('ignores pointer-down on sortable table header elements instead of starting drag-scroll (FS header sort fix)', () => {
      const { host, scrollBody } = bindDragScrollFixture();
      const scrollHead = document.createElement('div');
      scrollHead.className = 'dataTables_scrollHead';
      const thead = document.createElement('thead');
      const headerRow = document.createElement('tr');
      const th = document.createElement('th');
      const sortSpan = document.createElement('span');
      th.appendChild(sortSpan);
      headerRow.appendChild(th);
      thead.appendChild(headerRow);
      scrollHead.appendChild(thead);
      host.appendChild(scrollHead);

      [thead, headerRow, th, sortSpan].forEach(target => {
        (host as any).setPointerCapture.calls.reset();
        const event = pointerDown(target);

        expect(event.preventDefault).not.toHaveBeenCalled();
        expect(scrollBody.classList.contains('dragging')).toBeFalse();
        expect((host as any).setPointerCapture).not.toHaveBeenCalled();
      });

      host.remove();
    });
  });

  // Display CODE vs NAME Reconciliation (2026-08-25): docDecision's mock data currently defines
  // CODE and NAME as the same literal string, so this is future-proofing only, not a live-visible
  // fix — but the DOC Decision column renderer must resolve via FundingSubmDropdownLookupService
  // exactly like Grant Detail's read-only display, with the same fallback-to-raw-code behavior.
  describe('DOC Decision CODE-vs-NAME display fix (2026-08-25)', () => {
    it('DOC Decision column renders a known CODE as its NAME via docDecisionDisplayMap', () => {
      const column = (component.dtOptions.columns as any[]).find(col => col.title === 'DOC Decision');
      expect(column.render('Pay', null, {})).toBe('Pay');
      expect(column.render('Do Not Pay', null, {})).toBe('Do Not Pay');
    });

    it('DOC Decision column falls back to the raw code for an unresolvable value instead of throwing or blanking out', () => {
      const column = (component.dtOptions.columns as any[]).find(col => col.title === 'DOC Decision');
      expect(column.render('Some Future Code', null, {})).toBe('Some Future Code');
    });
  });

  describe('NDIRD list export parity (FS-2326)', () => {
    it('keeps Export and maps the sliced 28-column contract to indices 0 through 27', fakeAsync(() => {
      component.isNciDirector = true;
      spyOn(component.dtTrigger, 'next');
      component.ngAfterViewInit();

      const buttons = component.dtOptions.buttons as any[];
      const exportButton = buttons.find(button => (button.className || '').includes('btn-export-all'));
      expect(buttons.length).toBe(2);
      expect(exportButton).toBeTruthy();
      expect(exportButton.exportOptions.columns).toEqual(Array.from({ length: 28 }, (_, index) => index));
      expect((component.dtOptions.columns as any[]).length).toBe(28);
      tick(100);
    }));

    it('selects the identical 28 exported headers in the identical order as non-NDIRD', fakeAsync(() => {
      const nonNciFixture = TestBed.createComponent(SearchListsComponent);
      nonNciFixture.detectChanges();
      const nonNciComponent = nonNciFixture.componentInstance;
      spyOn(nonNciComponent.dtTrigger, 'next');
      nonNciComponent.ngAfterViewInit();
      const nonNciButton = (nonNciComponent.dtOptions.buttons as any[])
        .find(button => (button.className || '').includes('btn-export-all'));
      const nonNciColumns = nonNciComponent.dtOptions.columns as any[];
      const nonNciHeaders = nonNciButton.exportOptions.columns.map((index: number) => nonNciColumns[index].title);

      component.isNciDirector = true;
      spyOn(component.dtTrigger, 'next');
      component.ngAfterViewInit();
      const nciButton = (component.dtOptions.buttons as any[])
        .find(button => (button.className || '').includes('btn-export-all'));
      const nciColumns = component.dtOptions.columns as any[];
      const nciHeaders = nciButton.exportOptions.columns.map((index: number) => nciColumns[index].title);

      expect(nciHeaders).toEqual(nonNciHeaders);
      expect(nciHeaders.length).toBe(28);
      tick(100);
      nonNciFixture.destroy();
    }));

    it('enables or disables Export by row count exactly as for other callers', () => {
      component.isNciDirector = true;
      const button = jasmine.createSpyObj('exportButton', ['enable', 'disable']);
      const rowCount = jasmine.createSpy('count').and.returnValue(1);
      const dt = {
        rows: () => ({ count: rowCount }),
        button: jasmine.createSpy('button').and.returnValue(button)
      } as any;

      (component as any).updateExportButtonState(dt);
      expect(dt.button).toHaveBeenCalledWith(1);
      expect(button.enable).toHaveBeenCalled();
      expect(button.disable).not.toHaveBeenCalled();

      rowCount.and.returnValue(0);
      (component as any).updateExportButtonState(dt);
      expect(button.disable).toHaveBeenCalled();
    });

    it('includes the selected NCI tab with the ordered-row request and preserves the file name', fakeAsync(() => {
      component.isNciDirector = true;
      component.listId = 123;
      const dt = {
        rows: jasmine.createSpy('rows').and.returnValue({
          data: () => ({ toArray: () => [{ applId: 9 }, { applId: 5 }] })
        })
      };
      component.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      const httpSpy = TestBed.inject(HttpClient) as jasmine.SpyObj<HttpClient>;
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      const anchor = { click: jasmine.createSpy('click'), download: '', href: '' } as any;
      spyOn(document, 'createElement').and.returnValue(anchor);

      component.exportGrantListResults();
      tick();

      expect(dt.rows).toHaveBeenCalledWith({ order: 'current', search: 'none' });
      expect((httpSpy.post as any)).toHaveBeenCalledWith(
        '/i2efsws/api/v1/funding-submissions/lists/123/grants/export',
        { orderedApplIds: [9, 5], nciTab: 'all' },
        jasmine.objectContaining({ responseType: 'arraybuffer' as any })
      );
      expect(anchor.download).toBe('funding_submissions_lists_result_all.xls');
    }));
  });

  // FS-2107: the List View export must POST every row's APPL_ID in the current sort order (all rows,
  // not selected rows, the current page, or DataTables-search-filtered rows).
  describe('exportGrantListResults (FS-2107)', () => {
    let httpSpy: jasmine.SpyObj<HttpClient>;
    let loaderService: LoaderService;
    let loggerSpy: jasmine.SpyObj<NGXLogger>;

    function fakeDt(rows: any[]) {
      return {
        rows: jasmine.createSpy('rows').and.returnValue({
          data: () => ({ toArray: () => rows })
        })
      };
    }

    beforeEach(() => {
      httpSpy = TestBed.inject(HttpClient) as jasmine.SpyObj<HttpClient>;
      loggerSpy = TestBed.inject(NGXLogger) as jasmine.SpyObj<NGXLogger>;
      loaderService = TestBed.inject(LoaderService);
      (loaderService.show as jasmine.Spy).calls.reset();
      (loaderService.hide as jasmine.Spy).calls.reset();
      component.listId = 123;
    });

    it('reads rows({ order: "current", search: "none" }) and posts every non-null APPL_ID in exact row order', fakeAsync(() => {
      const dt = fakeDt([{ applId: 5 }, { applId: null }, { applId: 9 }, { applId: undefined }, { applId: 2 }]);
      component.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      // Populate selected rows / a divergent "current page" to prove they are NOT the export source.
      component.selectedRows = new Map<number, any>([[999, { applId: 999 }]]);
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      const anchor = { click: jasmine.createSpy('click'), download: '', href: '' } as any;
      spyOn(document, 'createElement').and.returnValue(anchor);

      component.exportGrantListResults();
      tick();

      expect(dt.rows).toHaveBeenCalledWith({ order: 'current', search: 'none' });
      expect((httpSpy.post as any)).toHaveBeenCalledWith(
        '/i2efsws/api/v1/funding-submissions/lists/123/grants/export',
        { orderedApplIds: [5, 9, 2] },
        jasmine.objectContaining({ responseType: 'arraybuffer' as any })
      );
      expect(loaderService.show).toHaveBeenCalled();
      expect(loaderService.hide).toHaveBeenCalled();
      expect(anchor.download).toBe('funding_submissions_lists_result_all.xls');
      expect(anchor.click).toHaveBeenCalled();
    }));

    it('sends the selected NCI tab and DOC filter with every current-order row across pages', fakeAsync(() => {
      const dt = fakeDt([{ applId: 9 }, { applId: 5 }, { applId: 4 }, { applId: 2 }]);
      component.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      component.isNciDirector = true;
      component.selectedNciTab = 'rejected';
      component.filteredDoc = 'DCB';
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      spyOn(document, 'createElement').and.returnValue({ click: () => {}, download: '', href: '' } as any);

      component.exportGrantListResults();
      tick();

      expect(dt.rows).toHaveBeenCalledWith({ order: 'current', search: 'none' });
      expect((httpSpy.post as any).calls.mostRecent().args[1]).toEqual({
        orderedApplIds: [9, 5, 4, 2],
        nciTab: 'rejected',
        docAbbreviation: 'DCB'
      });
    }));

    it('keeps the OEFIA and DOC request shape unchanged', fakeAsync(() => {
      const dt = fakeDt([{ applId: 9 }, { applId: 5 }]);
      component.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      component.isNciDirector = false;
      component.docFundingListCor = true;
      component.selectedNciTab = 'approved';
      component.filteredDoc = 'DCB';
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      spyOn(document, 'createElement').and.returnValue({ click: () => {}, download: '', href: '' } as any);

      component.exportGrantListResults();
      tick();

      expect((httpSpy.post as any).calls.mostRecent().args[1]).toEqual({ orderedApplIds: [9, 5] });
    }));

    it('does not derive the exported IDs from selectedRows', fakeAsync(() => {
      const dt = fakeDt([{ applId: 5 }, { applId: 9 }]);
      component.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      component.selectedRows = new Map<number, any>([[999, { applId: 999 }]]);
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      spyOn(document, 'createElement').and.returnValue({ click: () => {}, download: '', href: '' } as any);

      component.exportGrantListResults();
      tick();

      const body = httpSpy.post.calls.mostRecent().args[1] as any;
      expect(body.orderedApplIds).toEqual([5, 9]);
      expect(body.orderedApplIds).not.toContain(999);
    }));

    it('remains valid for an empty table (orderedApplIds: [])', fakeAsync(() => {
      const dt = fakeDt([]);
      component.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      spyOn(document, 'createElement').and.returnValue({ click: () => {}, download: '', href: '' } as any);

      component.exportGrantListResults();
      tick();

      expect((httpSpy.post as any)).toHaveBeenCalledWith(
        '/i2efsws/api/v1/funding-submissions/lists/123/grants/export',
        { orderedApplIds: [] },
        jasmine.objectContaining({ responseType: 'arraybuffer' as any })
      );
    }));

    it('hides the loader and logs when the HTTP export fails', fakeAsync(() => {
      const dt = fakeDt([{ applId: 5 }]);
      component.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      const error = new Error('boom');
      httpSpy.post.and.returnValue(throwError(() => error));

      component.exportGrantListResults();
      tick();

      expect(loaderService.hide).toHaveBeenCalled();
      expect(loggerSpy.error).toHaveBeenCalledWith('Grant list export failed', error);
    }));

    it('hides the loader and logs when the DataTables instance rejects, without posting', fakeAsync(() => {
      const error = new Error('no dt');
      component.dtElement = { dtInstance: Promise.reject(error) } as any;

      component.exportGrantListResults();
      tick();

      expect(httpSpy.post).not.toHaveBeenCalled();
      expect(loaderService.hide).toHaveBeenCalled();
      expect(loggerSpy.error).toHaveBeenCalledWith('Grant list export failed: unable to resolve DataTables instance', error);
    }));

    it('hides the loader and logs when the DataTables instance is unavailable, without posting', () => {
      component.dtElement = undefined as any;

      component.exportGrantListResults();

      expect(httpSpy.post).not.toHaveBeenCalled();
      expect(loaderService.hide).toHaveBeenCalled();
      expect(loggerSpy.error).toHaveBeenCalledWith('Grant list export failed: DataTables instance is not available');
    });

    it('declares exportOptions.columns as exactly 1 through 28 (checkbox 0 and Action 29 excluded)', () => {
      component.ngAfterViewInit();
      const exportButton = (component.dtOptions.buttons as any[]).find(b => (b.className || '').includes('btn-export-all'));
      expect(exportButton).toBeTruthy();
      expect(component.dtOptions.serverSide).toBeFalse();
      expect(exportButton.exportOptions.columns).toEqual(Array.from({ length: 28 }, (_, i) => i + 1));
    });

    describe('viewPDF Justification delivery (FS-2215)', () => {
      let httpSpy: jasmine.SpyObj<HttpClient>;
      let loaderService: LoaderService;

      beforeEach(() => {
        httpSpy = TestBed.inject(HttpClient) as jasmine.SpyObj<HttpClient>;
        loaderService = TestBed.inject(LoaderService);
        (loaderService.show as any).calls.reset();
        (loaderService.hide as any).calls.reset();
        component.listId = 42;
        component.selectedRows = new Map<number, any>([[9, {}], [3, {}]]);
      });

      for (const docType of ['AB', 'SS', 'both']) {
        it(`posts ${docType} through the FS document report broker`, fakeAsync(() => {
          component.selectedViewDoc = docType;
          const response = new Blob(['pdf'], { type: 'application/pdf' });
          httpSpy.post.and.returnValue(of(response) as any);
          spyOn(window, 'open');
          spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
          spyOn(window.URL, 'revokeObjectURL');

          component.viewPDF();
          tick();

          expect((httpSpy.post as any)).toHaveBeenCalledWith(
            '/i2efsws/api/v1/funding-submissions/lists/42/document-report',
            { applIds: [9, 3], docType }, { responseType: 'blob' });
          expect(window.open).toHaveBeenCalledWith('blob:test', 'session');
          tick();
          expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
        }));
      }

      it('posts ordered numeric IDs for JST and opens/revokes the returned PDF blob', fakeAsync(() => {
        component.selectedViewDoc = 'JST';
        const response = new Blob(['pdf'], { type: 'application/pdf' });
        httpSpy.post.and.returnValue(of(response) as any);
        spyOn(window, 'open');
        spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
        spyOn(window.URL, 'revokeObjectURL');

        component.viewPDF();
        tick();

        expect((httpSpy.post as any)).toHaveBeenCalledWith(
          '/i2efsws/api/v1/funding-submissions/lists/42/justification-pdf',
          { applIds: [9, 3] }, { responseType: 'blob' });
        expect(window.open).toHaveBeenCalledWith('blob:test', 'session');
        tick();
        expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:test');
        expect(loaderService.show).toHaveBeenCalled();
        expect(loaderService.hide).toHaveBeenCalled();
      }));

      it('sets justificationWarningMessage on empty response (204) and does not open a window', fakeAsync(() => {
        component.selectedViewDoc = 'JST';
        const emptyBlob = new Blob([], { type: 'application/pdf' });
        httpSpy.post.and.returnValue(of(emptyBlob) as any);
        spyOn(window, 'open');

        component.viewPDF();
        tick();

        expect(window.open).not.toHaveBeenCalled();
        expect(component.justificationWarningMessage).toBe('No justifications found for the selected grant(s).');
        expect(loaderService.hide).toHaveBeenCalled();
      }));

      it('decodes the blob 404 message to justificationWarningMessage and does not open a window or trigger window.alert', async () => {
        component.selectedViewDoc = 'JST';
        const message = 'No justifications found for the selected grant(s).';
        httpSpy.post.and.returnValue(throwError(() => new HttpErrorResponse({
          status: 404, error: new Blob([message], { type: 'text/plain' })
        })) as any);
        spyOn(window, 'open');
        spyOn(window, 'alert');

        component.viewPDF();
        await new Promise(resolve => setTimeout(resolve, 50));

        expect(window.open).not.toHaveBeenCalled();
        expect(window.alert).not.toHaveBeenCalled();
        expect(component.justificationWarningMessage).toBe(message);
        expect(loaderService.hide).toHaveBeenCalled();
      });

      it('sets justificationWarningMessage on unexpected HTTP error and does not trigger window.alert', fakeAsync(() => {
        component.selectedViewDoc = 'JST';
        httpSpy.post.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })) as any);
        spyOn(window, 'open');
        spyOn(window, 'alert');

        component.viewPDF();
        tick();

        expect(window.open).not.toHaveBeenCalled();
        expect(window.alert).not.toHaveBeenCalled();
        expect(component.justificationWarningMessage)
          .toBe('Something unexpected has happened, please contact tech support at tech-support@example.test');
        expect(loaderService.hide).toHaveBeenCalled();
      }));
    });
  });

  describe('Review Status for DOC assignments', () => {
    let userSessionServiceSpy: jasmine.SpyObj<AppUserSessionService>;

    beforeEach(() => {
      userSessionServiceSpy = TestBed.inject(AppUserSessionService) as jasmine.SpyObj<AppUserSessionService>;
      component.docFundingListCor = true;
      component.isNciDirector = false;
    });

    function loadGrants(grants: any[], docs?: any[]): void {
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({ grants, docs }));
      (component as any).loadListMeta();
      fixture.detectChanges();
    }

    it('hides Review Status for a single distinct assigned DOC', () => {
      userSessionServiceSpy.getDocFundingSubmissionCoordinatorDocAbbrevs.and.returnValue(['DCB', ' dcb ', '']);
      loadGrants([{ applId: 1, doc: 'DCB', reviewStatus: 'DOC Review' }]);

      expect(component.showReviewStatus).toBeFalse();
      expect(fixture.nativeElement.textContent).not.toContain('Review Status');
    });

    it('shows Review Status for multiple assignments even when only one has grants', () => {
      userSessionServiceSpy.getDocFundingSubmissionCoordinatorDocAbbrevs.and.returnValue(['DCB', 'DCP']);
      loadGrants([
        { applId: 1, doc: 'DCB', reviewStatus: 'DOC Review' },
        { applId: 2, doc: 'DTP', reviewStatus: 'OEFIA Review' }
      ]);

      expect(component.showReviewStatus).toBeTrue();
      expect(fixture.nativeElement.textContent).toContain('Review Status');
      const rows: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.doc-row'));
      expect(rows.length).toBe(1);
      expect(rows[0].querySelector('.doc-name')?.textContent?.trim()).toBe('DCB');
      expect(rows[0].querySelector('.doc-count')?.textContent?.trim()).toBe('1');
    });

    it('renders all review stages with total counts and filters by the clicked DOC', () => {
      userSessionServiceSpy.getDocFundingSubmissionCoordinatorDocAbbrevs.and.returnValue(['DCB', 'DCP', 'DTP']);
      loadGrants([
        { applId: 1, doc: 'DCB', docNonId: 1, reviewStatus: 'Under DOC Review' },
        { applId: 2, doc: 'DCP', docNonId: 2, reviewStatus: 'OEFIA Review' },
        { applId: 3, doc: 'DTP', docNonId: 3, reviewStatus: 'NCI Director Review' },
        { applId: 4, doc: 'DTP', docNonId: 3, reviewStatus: 'OEFIA Review' }
      ], [
        { nonId: 1, currentStatusCode: 'DOCREVIEW' },
        { nonId: 2, currentStatusCode: 'OEFIAREVIEW' },
        { nonId: 3, currentStatusCode: 'DIRECTORREVIEW' }
      ]);

      const rows: HTMLElement[] = Array.from(fixture.nativeElement.querySelectorAll('.doc-row'));
      expect(rows.map(row => row.querySelector('.doc-status')?.textContent?.trim()))
        .toEqual(['DOC Review', 'OEFIA Review', 'NCI Director Review']);
      expect(rows.map(row => row.querySelector('.doc-count')?.textContent?.trim())).toEqual(['1', '1', '2']);

      (rows[2].querySelector('.doc-count') as HTMLAnchorElement).click();
      const callback = jasmine.createSpy('callback');
      component.ajaxCall(component, {}, callback);

      expect(component.filteredDoc).toBe('DTP');
      expect(callback.calls.mostRecent().args[0].data.map(grant => grant.applId)).toEqual([3, 4]);
      expect(callback.calls.mostRecent().args[0].recordsFiltered).toBe(2);
    });

    it('preserves non-DOC visibility and the NCI Director exclusion', () => {
      component.docFundingListCor = false;
      expect(component.showReviewStatus).toBeTrue();
      component.isNciDirector = true;
      expect(component.showReviewStatus).toBeFalse();
    });
  });

  describe('Review Status docs[] consumption (FS-2106 §12)', () => {
    const withActualDocStatus = <T>(grants: T[], code: string): T[] => {
      grants.forEach(grant => (grant as any).docNonId = 900);
      (component as any).actualDocStatusCodes = new Map([[900, code]]);
      return grants;
    };

    it('orders Review Status alphabetically by DOC before splitting into columns', () => {
      component.docFundingListCor = false;
      const grants = withActualDocStatus(['DTP', 'DCP', 'DCTD', 'DCB', 'DCCPS', 'DCB'].map(doc => ({
        doc,
        reviewStatus: 'DOC Review'
      })), 'DOCREVIEW');

      const columns = (component as any).buildDocStatusColumns(grants);

      expect(columns.map(column => column.map(item => item.doc)))
        .toEqual([['DCB', 'DCCPS', 'DCP', 'DCTD'], ['DTP']]);
      expect(columns[0][0].count).toBe(2);
      expect(columns[0][0].status).toBe('DOC Review');
    });

    describe('NCI Director Review sent count (FS-2712)', () => {
      beforeEach(() => {
        component.docFundingListCor = false;
      });

      it('counts only Pay grants as sent for a DOC with one Pay and six Do Not Pay grants', () => {
        const grants = withActualDocStatus([
          { doc: 'OCC', reviewStatus: 'NCI Director Review', docDecision: 'Pay' },
          ...Array.from({ length: 6 }, () => ({ doc: 'OCC', reviewStatus: 'NCI Director Review', docDecision: 'DNP' }))
        ], 'DIRECTORREVIEW');

        const item = (component as any).buildDocStatusColumns(grants)[0][0];

        expect(item.status).toBe('NCI Director Review');
        expect(item.count).toBe(7);
        expect(item.countDisplay).toBe('1/7');
      });

      it('still displays n/n when every Director Review grant is Pay', () => {
        const grants = withActualDocStatus(
          [1, 2, 3].map(() => ({ doc: 'DCB', reviewStatus: 'NCI Director Review', docDecision: 'Pay' })),
          'DIRECTORREVIEW'
        );

        const item = (component as any).buildDocStatusColumns(grants)[0][0];

        expect(item.countDisplay).toBe('3/3');
      });

      it('requires both Director Review status and a Pay decision', () => {
        const grants = withActualDocStatus([
          { doc: 'DTP', reviewStatus: 'NCI Director Review', docDecision: 'Pay' },
          { doc: 'DTP', reviewStatus: 'OEFIA Review', docDecision: 'Pay' },
          { doc: 'DTP', reviewStatus: 'NCI Director Review', docDecision: 'DNP' }
        ], 'DIRECTORREVIEW');

        const item = (component as any).buildDocStatusColumns(grants)[0][0];

        expect(item.status).toBe('NCI Director Review');
        expect(item.countDisplay).toBe('1/3');
      });

      it('counts every decision value isGrantDocDecisionPay() treats as Pay', () => {
        (component as any).docDecisionDisplayMap.set('P', 'Pay');
        const grants = withActualDocStatus([
          { doc: 'DCP', reviewStatus: 'NCI Director Review', docDecision: 'pay' },
          { doc: 'DCP', reviewStatus: 'NCI Director Review', docDecision: 'P' },
          { doc: 'DCP', reviewStatus: 'NCI Director Review', docDecision: 'DNP' }
        ], 'DIRECTORREVIEW');
        spyOn(component as any, 'isGrantDocDecisionPay').and.callThrough();

        const item = (component as any).buildDocStatusColumns(grants)[0][0];

        expect(item.countDisplay).toBe('2/3');
        expect((component as any).isGrantDocDecisionPay).toHaveBeenCalledTimes(3);
      });

      it('keeps the actual Director DOC stage and 0/n when all remaining grants are projected OEFIA', () => {
        const grants = [1, 2].map(applId => ({
          applId, doc: 'DCB', docNonId: 111, reviewStatusCode: 'OEFIAREVIEW',
          reviewStatus: 'Under OEFIA Review', docDecision: 'Do Not Pay'
        }));
        fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
          grants,
          docs: [
            { nonId: 222, docAbbrev: 'DCB', currentStatusCode: 'DOCREVIEW' },
            { nonId: 111, docAbbrev: 'Other label', currentStatusCode: 'DIRECTORREVIEW' }
          ]
        }));

        (component as any).loadListMeta();

        expect(component.docStatusColumns[0][0]).toEqual(jasmine.objectContaining({
          doc: 'DCB', status: 'NCI Director Review', count: 2, countDisplay: '0/2'
        }));
        expect(component.currentReviewStatus).toBe('NCI Director Review');
        expect(component.isDocStageReadOnly(grants[0])).toBeFalse();
        component.docFundingListCor = true;
        (TestBed.inject(AppUserSessionService).getDocFundingSubmissionCoordinatorDocAbbrevs as jasmine.Spy)
          .and.returnValue(['DCB']);
        expect(component.isDocStageReadOnly(grants[0])).toBeTrue();
        expect((component as any).buildDocStatusColumns(grants)[0][0].countDisplay).toBe('2');
      });

      it('excludes a projected OEFIA Pay alias in an already-sent DOC from Send by DOC', () => {
        (component as any).docDecisionDisplayMap.set('P', 'Pay');
        fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
          grants: [
            { applId: 1, doc: 'DCB', docNonId: 111, reviewStatusCode: 'OEFIAREVIEW', docDecision: 'P' },
            { applId: 2, doc: 'DCP', docNonId: 222, reviewStatusCode: 'OEFIAREVIEW', docDecision: 'P' }
          ],
          docs: [
            { nonId: 111, currentStatusCode: 'DIRECTORREVIEW' },
            { nonId: 222, currentStatusCode: 'OEFIAREVIEW', currentStatusDescrip: 'Under Review' }
          ]
        }));

        (component as any).loadListMeta();
        component.onSendGrantsByDocClick();

        expect(component.hasSendByDocEligibleGrants).toBeTrue();
        expect(component.sendByDocDocs).toEqual([
          { doc: 'DCP', count: 1, selected: true, docNonIds: [222] }
        ]);
      });

      for (const docs of [undefined, [], [{ nonId: 222, currentStatusCode: 'OEFIAREVIEW' }],
        [{ nonId: 111, currentStatusCode: null }]]) {
        it(`excludes and logs Pay aliases with incomplete actual DOC metadata: ${JSON.stringify(docs)}`, () => {
          (component as any).docDecisionDisplayMap.set('P', 'Pay');
          fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
            grants: [{ applId: 1, doc: 'DCB', docNonId: 111, reviewStatusCode: 'OEFIAREVIEW', docDecision: 'P' }],
            docs
          }));

          (component as any).loadListMeta();
          component.onSendGrantsByDocClick();

          expect(component.hasSendByDocEligibleGrants).toBeFalse();
          expect(component.sendByDocDocs).toEqual([]);
          expect(TestBed.inject(NGXLogger).warn).toHaveBeenCalledWith(
            'Review Status stage and Send by DOC withheld for grants without matching actual DOC status metadata',
            { listId: component.listId, docNonIds: [111] }
          );
        });

        it(`does not fabricate a DOC stage from projected grant status with incomplete metadata: ${JSON.stringify(docs)}`, () => {
          fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
            grants: [
              { applId: 1, doc: 'DCB', docNonId: 111, reviewStatusCode: 'DIRECTORREVIEW',
                reviewStatus: 'Under NCI Director Review', docDecision: 'Pay' },
              { applId: 2, doc: 'DCB', docNonId: 111, reviewStatusCode: 'DRAFT', reviewStatus: 'Draft', docDecision: 'Pay' }
            ],
            docs
          }));

          (component as any).loadListMeta();

          expect(component.docStatusColumns[0][0]).toEqual(jasmine.objectContaining({
            doc: 'DCB', status: '', count: 2, countDisplay: '2'
          }));
          expect(component.isCurrentStatusDraft).toBeFalse();
          expect(TestBed.inject(NGXLogger).warn).toHaveBeenCalledWith(
            'Review Status stage and Send by DOC withheld for grants without matching actual DOC status metadata',
            { listId: component.listId, docNonIds: [111] }
          );
        });
      }

      it('rejects older same-list metadata after a funding readback and retains the deferred refresh', () => {
        component.listId = 42;
        const grants = [1, 2, 3, 4, 5, 6, 7].map(applId => ({
          applId, doc: 'DCB', docNonId: 111, docPriority: applId,
          docDecision: applId <= 2 ? 'Pay' : 'Do Not Pay',
          reviewStatus: applId <= 2 ? 'Under NCI Director Review' : 'Under OEFIA Review'
        }));
        const detail = { grants, docs: [{ nonId: 111, currentStatusCode: 'DIRECTORREVIEW' }] };
        (component as any).cachedGrants = grants.map(grant => ({ ...grant }));
        const olderResponse = new Subject<any>();
        fundingSubmissionsServiceSpy.getListDetail.and.returnValues(olderResponse, of(detail));
        (component as any).loadListMeta();

        (component as any).priorityCoordinator.applyReadback(42, 2, detail, false);
        olderResponse.next({ grants: [], docs: [] });
        olderResponse.complete();

        expect(olderResponse.observers.length).toBe(0);
        expect(component.docStatusColumns[0][0].countDisplay).toBe('2/7');
        expect(fundingSubmissionsServiceSpy.getListDetail).toHaveBeenCalledTimes(1);
        (component as any).priorityCoordinator.finishWrite(42, 2);
        expect(fundingSubmissionsServiceSpy.getListDetail).toHaveBeenCalledTimes(2);
        expect(component.docStatusColumns[0][0].countDisplay).toBe('2/7');
      });
    });

    it('OEFIA/FA case: a zero-grant-count DOC entry in docs[] is still rendered in Review Status', () => {
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
        listCode: '9-May 19th',
        totalGrants: 5,
        totalDocRecAmt: 12345,
        currentStatusDescrip: 'Under DOC Review',
        grants: [
          { applId: 1, doc: 'DCB', reviewStatus: 'Under DOC Review' },
          { applId: 2, doc: 'DCP', reviewStatus: 'Under DOC Review' }
        ],
        docs: [
          { docAbbrev: 'DCB', grantCount: 5, currentStatusDescrip: 'Under DOC Review' },
          { docAbbrev: 'DTP', grantCount: 0, currentStatusDescrip: 'Draft' }
        ]
      } as any));

      (component as any).loadListMeta();

      const items = ((component as any).docStatusColumns as any[][]).reduce((acc, col) => acc.concat(col), []);
      expect(items.length).toBe(2);
      const zeroCountEntry = items.find(item => item.doc === 'DTP');
      expect(zeroCountEntry).withContext('zero-grant-count DOC entry should still be rendered').toBeTruthy();
      expect(zeroCountEntry.count).toBe(0);
      expect(zeroCountEntry.status).toBe('Draft');
    });

    it('multi-DOC DOCFSCRD case: loadListMeta() renders every backend-scoped docs[] entry without any client-side re-filtering', () => {
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
        listCode: '9-May 19th',
        totalGrants: 7,
        totalDocRecAmt: 54321,
        currentStatusDescrip: 'Under DOC Review',
        grants: [
          { applId: 1, doc: 'DCB', reviewStatus: 'Under DOC Review' },
          { applId: 2, doc: 'DCB', reviewStatus: 'Under DOC Review' },
          { applId: 3, doc: 'DCB', reviewStatus: 'Under DOC Review' },
          { applId: 4, doc: 'DCP', reviewStatus: 'OEFIA Review' },
          { applId: 5, doc: 'DCP', reviewStatus: 'OEFIA Review' },
          { applId: 6, doc: 'DCP', reviewStatus: 'OEFIA Review' },
          { applId: 7, doc: 'DCP', reviewStatus: 'OEFIA Review' }
        ],
        docs: [
          { docAbbrev: 'DCB', grantCount: 3, currentStatusDescrip: 'Under DOC Review' },
          { docAbbrev: 'DCP', grantCount: 4, currentStatusDescrip: 'OEFIA Review' }
        ],
        callerDocNonIds: [111, 222]
      } as any));

      (component as any).loadListMeta();

      // Backend already pre-scoped grants/docs/totals for this caller's full (combined,
      // multi-DOC) set — the component must consume them as-is with no re-filtering.
      expect(component.totalGrants).toBe(7);
      expect(component.docRecommendedTotal).toBe(54321);
      expect((component as any).cachedGrants.length).toBe(7);

      const items = ((component as any).docStatusColumns as any[][]).reduce((acc, col) => acc.concat(col), []);
      expect(items.length).toBe(2);
      expect(items.find(item => item.doc === 'DCB')?.count).toBe(3);
      expect(items.find(item => item.doc === 'DCP')?.count).toBe(4);
    });

    it('docs[] absent (undefined) aggregates per-grant counts without inferring a DOC stage (FS-2712)', () => {
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
        listCode: '9-May 19th',
        totalGrants: 2,
        totalDocRecAmt: 100,
        currentStatusDescrip: 'Draft',
        grants: [
          { applId: 1, doc: 'DCB', reviewStatus: 'Draft' },
          { applId: 2, doc: 'DCB', reviewStatus: 'Draft' }
        ]
        // docs intentionally omitted
      } as any));

      (component as any).loadListMeta();

      const items = ((component as any).docStatusColumns as any[][]).reduce((acc, col) => acc.concat(col), []);
      expect(items.length).toBe(1);
      expect(items[0].doc).toBe('DCB');
      expect(items[0].count).toBe(2);
      expect(items[0].status).toBe('');
    });

    it('docs[] explicitly empty ([]) renders an empty Review Status section, never a fallback', () => {
      fundingSubmissionsServiceSpy.getListDetail.and.returnValue(of({
        listCode: '9-May 19th',
        totalGrants: 0,
        totalDocRecAmt: 0,
        currentStatusDescrip: 'Draft',
        grants: [
          { applId: 1, doc: 'DCB', reviewStatus: 'Draft' }
        ],
        docs: []
      } as any));

      (component as any).loadListMeta();

      expect((component as any).docStatusColumns).toEqual([]);
    });

    it('no leftover reference to the removed applyCallerDocScope/resolveCallerDocLabel methods or the old scalar callerDocNonId field remains', () => {
      expect((component as any).applyCallerDocScope).toBeUndefined();
      expect((component as any).resolveCallerDocLabel).toBeUndefined();
      expect((component as any).callerDocNonId).toBeUndefined();
    });
  });
});
