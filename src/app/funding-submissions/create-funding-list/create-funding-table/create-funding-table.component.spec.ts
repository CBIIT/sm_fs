import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { Observable, of, throwError } from 'rxjs';
import { Router } from '@angular/router';
import { NGXLogger } from 'ngx-logger';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { FundingSubmissionAddGrantsToListRequestDto, FundingSubmissionAddGrantsToListResultDto, FundingSubmissionsService } from '@cbiit/i2efsws-lib';
import { AppPropertiesService, LoaderService } from '@cbiit/i2ecui-lib';
import { HttpClient } from '@angular/common/http';

import { CreateFundingTableComponent } from './create-funding-table.component';
import { FundingSubmDropdownLookupService } from '../../funding-subm-dropdown-lookup.service';

/**
 * Unit tests for the "Grant Search Results checkbox disable" feature (Compass item 10):
 * the grant search results grid's row checkbox must be disabled — with a "Already exists in a
 * list." tooltip — for any grant already in a list under the backend's `checkboxDisabled` /
 * `existsInListSelectionDate` computed fields, and the header checkbox must select/deselect only
 * the *enabled* rows on the *current* page.
 *
 * `ngAfterViewInit()` (which builds `dtOptions`, including `rowCallback`/`initComplete`) is
 * deliberately invoked here — unlike some other DataTables-backed specs in this repo that skip
 * it — because the behavior under test lives entirely inside those callbacks. The live DataTables
 * instance itself is never initialized (no `dtTrigger.next()`/real `<table>` render), so
 * `dtElement`/`dt.table(0)` are never touched by these tests; only the pure
 * `rowCallback`/`toggleRowSelection`/`applySelectAllToggle`/`isRowSelectable`/`allDataSelected`
 * logic is exercised, consistent with this repo's convention of extracting small private
 * testable seams out of jQuery/DataTables callbacks (see `search-lists.component.spec.ts`'s
 * `fakeJq()` helper for precedent).
 */
describe('CreateFundingTableComponent — Grant Search Results checkbox disable (Compass item 10)', () => {
  let component: CreateFundingTableComponent;
  let fixture: ComponentFixture<CreateFundingTableComponent>;
  let modalRefSpy: jasmine.SpyObj<any>;
  const testWindow = window as unknown as { $: unknown };
  let originalJquery: unknown;

  /** Minimal chainable jQuery stand-in that records calls and lets tests fire a captured handler. */
  function fakeJq() {
    const handlers: { [event: string]: () => void } = {};
    const jq: any = {
      off: jasmine.createSpy('off').and.callFake(() => jq),
      on: jasmine.createSpy('on').and.callFake((event: string, handler: () => void) => {
        handlers[event] = handler;
        return jq;
      }),
      addClass: jasmine.createSpy('addClass').and.callFake(() => jq),
      removeClass: jasmine.createSpy('removeClass').and.callFake(() => jq),
      toggleClass: jasmine.createSpy('toggleClass').and.callFake(() => jq),
      attr: jasmine.createSpy('attr').and.callFake(() => jq),
      removeAttr: jasmine.createSpy('removeAttr').and.callFake(() => jq),
      closest: jasmine.createSpy('closest').and.callFake(() => jq),
      find: jasmine.createSpy('find').and.callFake(() => jq),
      not: jasmine.createSpy('not').and.callFake(() => jq),
      _trigger(event: string) {
        handlers[event]?.();
      }
    };
    return jq;
  }

  /** A fake DataTables row DOM node whose per-column cells never trigger the Excel-fix cleanup. */
  function fakeRowNode(): any {
    return {
      childNodes: {
        item: (_i: number) => ({ childNodes: { length: 0 } })
      }
    };
  }

  beforeEach(async () => {
    // ngOnInit()/ngAfterViewInit() touch the global jQuery/DataTables plugin object, which isn't
    // loaded in the Karma test env — stub the pieces this component actually reaches for. Reset
    // unconditionally (not `||=`) since individual tests below reassign `window.$` to a jasmine
    // spy and must not leak that spy into the next test's beforeEach.
    originalJquery = testWindow.$;
    testWindow.$ = { fn: { DataTable: { ext: { pager: {} } } } };

    const fundingSubmissionsServiceSpy = jasmine.createSpyObj('FundingSubmissionsService', [
      'getSelectionDateCodes', 'searchGrants', 'addGrantsToList', 'searchLists'
    ]);
    fundingSubmissionsServiceSpy.getSelectionDateCodes.and.returnValue(of([]));

    const loaderServiceSpy = jasmine.createSpyObj('LoaderService', ['show', 'hide']);
    const propertiesServiceSpy = jasmine.createSpyObj('AppPropertiesService', ['getProperty']);
    propertiesServiceSpy.getProperty.and.callFake((key: string) =>
      key === 'TECH_SUPPORT_EMAIL' ? 'tech-support@example.test' : '');
    const routerSpy = jasmine.createSpyObj('Router', ['navigate']);
    modalRefSpy = jasmine.createSpyObj('NgbModalRef', ['close', 'dismiss']);
    const modalServiceSpy = jasmine.createSpyObj('NgbModal', ['open']);
    modalServiceSpy.open.and.returnValue(modalRefSpy);
    const dropdownLookupServiceSpy = jasmine.createSpyObj('FundingSubmDropdownLookupService', ['getAddGrantsSelectionDates']);
    dropdownLookupServiceSpy.getAddGrantsSelectionDates.and.returnValue(of([]));

    await TestBed.configureTestingModule({
      declarations: [CreateFundingTableComponent],
      schemas: [NO_ERRORS_SCHEMA],
      providers: [
        { provide: FundingSubmissionsService, useValue: fundingSubmissionsServiceSpy },
        { provide: LoaderService, useValue: loaderServiceSpy },
        { provide: AppPropertiesService, useValue: propertiesServiceSpy },
        { provide: NGXLogger, useValue: jasmine.createSpyObj('NGXLogger', ['debug', 'error', 'warn']) },
        { provide: NgbModal, useValue: modalServiceSpy },
        { provide: FundingSubmDropdownLookupService, useValue: dropdownLookupServiceSpy },
        { provide: Router, useValue: routerSpy },
        { provide: HttpClient, useValue: jasmine.createSpyObj('HttpClient', ['post']) }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(CreateFundingTableComponent);
    component = fixture.componentInstance;
    fixture.detectChanges(); // runs ngOnInit()
    component.ngAfterViewInit(); // builds dtOptions (rowCallback/initComplete/headerCallback)
  });

  afterEach(() => {
    testWindow.$ = originalJquery;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('loads eligible list names afresh when opening Add Grants, without calling the shared lookup', () => {
    const lookup = TestBed.inject(FundingSubmDropdownLookupService) as jasmine.SpyObj<FundingSubmDropdownLookupService>;
    const generated = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
    lookup.getAddGrantsSelectionDates.and.returnValues(
      of([{ code: 'NEW', name: 'New list' }, { code: 'EXISTING', description: 'Existing list' }]),
      of([{ code: 'NEW' }])
    );
    component.addSelectedToList();
    expect(component.selectionDateOptions).toEqual([{ id: 'NEW', text: 'New list' }, { id: 'EXISTING', text: 'Existing list' }]);
    component.addSelectedToList();
    expect(component.selectionDateOptions).toEqual([{ id: 'NEW', text: 'NEW' }]);
    expect(generated.getSelectionDateCodes).not.toHaveBeenCalled();
  });

  it('clears stale options and reports lookup failure', () => {
    const lookup = TestBed.inject(FundingSubmDropdownLookupService) as jasmine.SpyObj<FundingSubmDropdownLookupService>;
    lookup.getAddGrantsSelectionDates.and.returnValue(throwError(() => new Error('unavailable')));
    component.selectionDateOptions = [{ id: 'stale', text: 'Stale' }];
    component.addSelectedToList();
    expect(component.selectionDateOptions).toEqual([]);
    expect(component.saveToListErrorMessage).toContain('Unable to load available list names');
  });

  it('renders the Save Grant List modal copy with the "List Name" label text', () => {
    const modalView = (component as any).addToListModalRef.createEmbeddedView({});
    modalView.detectChanges();
    const rendered = modalView.rootNodes
      .map((node: any) => node.textContent || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    const renderedHtml = modalView.rootNodes
      .map((node: any) => node.outerHTML || '')
      .join(' ');

    expect(rendered).toContain('Choose a list name from the drop-down to add the selected grant(s) to the list.');
    expect(rendered).toContain('List Name');
    expect(renderedHtml).toContain('Select a List Name.');
  });

  describe('Save Grant List modal errors (FS-2220)', () => {
    beforeEach(() => {
      component.selectedRows.set(100, { applId: 100 } as any);
      component.selectedRows.set(101, { applId: 101 } as any);
      component.grantList = [{ selected: true }, { selected: true }] as any;
      (component as any).modalRef = modalRefSpy;
      component.selectedDate = '202608';
    });

    it('keeps the modal open and shows the plain-text 400 error when a new list would contain zero grants', () => {
      const selectedRowsBefore = Array.from(component.selectedRows.entries());
      const grantSelectionsBefore = component.grantList.map((row: any) => row.selected);
      const serviceSpy = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      serviceSpy.addGrantsToList.and.returnValue(throwError(() => ({
        status: 400,
        error: 'A Funding List must contain at least one grant.'
      })));

      component.saveToList();

      expect(component.saveToListErrorMessage).toBe('A Funding List must contain at least one grant.');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(Array.from(component.selectedRows.entries())).toEqual(selectedRowsBefore);
      expect(component.grantList.map((row: any) => row.selected)).toEqual(grantSelectionsBefore);
    });

    it('uses neutral copy for a structured or unrecognized local 400 response', () => {
      const serviceSpy = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      serviceSpy.addGrantsToList.and.returnValue(throwError(() => ({
        status: 400,
        url: '/i2efsws/api/v1/funding-submissions/lists',
        error: {
          status: 400,
          error: 'Bad Request',
          path: '/i2efsws/api/v1/funding-submissions/lists',
          message: 'Unverified framework detail'
        },
        message: 'Http failure response for /i2efsws/api/v1/funding-submissions/lists: 400'
      })));

      component.saveToList();

      expect(component.saveToListErrorMessage).toBe('Something unexpected has happened, please contact tech support at tech-support@example.test.');
      expect(component.saveToListErrorMessage).not.toContain('/i2efsws');
      expect(component.saveToListErrorMessage).not.toContain('400');
      expect(component.saveToListErrorMessage).not.toContain('Unverified');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(modalRefSpy.dismiss).not.toHaveBeenCalled();
    });

    it('uses neutral copy for an unrecognized plain-text local 400 response', () => {
      const serviceSpy = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      serviceSpy.addGrantsToList.and.returnValue(throwError(() => ({
        status: 400,
        error: 'Unverified server validation text.'
      })));

      component.saveToList();

      expect(component.saveToListErrorMessage).toBe('Something unexpected has happened, please contact tech support at tech-support@example.test.');
      expect(component.saveToListErrorMessage).not.toContain('Unverified');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(modalRefSpy.dismiss).not.toHaveBeenCalled();
    });

    it('shows a safe conflict message and preserves the modal context after a 409', () => {
      const selectedRowsBefore = Array.from(component.selectedRows.entries());
      const grantSelectionsBefore = component.grantList.map((row: any) => row.selected);
      const selectedDateBefore = component.selectedDate;
      const loaderServiceSpy = TestBed.inject(LoaderService) as jasmine.SpyObj<LoaderService>;
      const serviceSpy = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      serviceSpy.addGrantsToList.and.returnValue(throwError(() => ({
        status: 409,
        url: '/i2efsws/api/v1/funding-submissions/lists',
        message: 'Http failure response for /i2efsws/api/v1/funding-submissions/lists: 409 409'
      })));

      component.saveToList();

      expect(component.saveToListErrorMessage).toBe(
        'The selected grants could not be added to this list. Please review the list or contact support for assistance.'
      );
      expect(component.saveToListErrorMessage).not.toContain('/i2efsws');
      expect(component.saveToListErrorMessage).not.toContain('409');
      expect(component.saveToListErrorMessage).not.toContain('Http failure');
      expect(loaderServiceSpy.hide).toHaveBeenCalled();
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(modalRefSpy.dismiss).not.toHaveBeenCalled();
      expect(component.selectedDate).toBe(selectedDateBefore);
      expect(Array.from(component.selectedRows.entries())).toEqual(selectedRowsBefore);
      expect(component.grantList.map((row: any) => row.selected)).toEqual(grantSelectionsBefore);
    });

    it('dismisses the modal and clears transport text for a globally handled error', () => {
      const loaderServiceSpy = TestBed.inject(LoaderService) as jasmine.SpyObj<LoaderService>;
      const serviceSpy = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      component.saveToListErrorMessage = 'Http failure response for /i2efsws/api/v1/funding-submissions/lists: 500';
      serviceSpy.addGrantsToList.and.returnValue(throwError(() => ({
        status: 500,
        url: '/i2efsws/api/v1/funding-submissions/lists',
        message: 'Http failure response for /i2efsws/api/v1/funding-submissions/lists: 500'
      })));

      component.saveToList();

      expect(loaderServiceSpy.hide).toHaveBeenCalled();
      expect(component.saveToListErrorMessage).toBe('');
      expect(component.saveToListErrorMessage).not.toContain('/i2efsws');
      expect(component.saveToListErrorMessage).not.toContain('500');
      expect(modalRefSpy.dismiss).toHaveBeenCalled();
      expect(modalRefSpy.close).not.toHaveBeenCalled();
    });

    it('clears any prior error message on successful save', () => {
      component.saveToListErrorMessage = 'A Funding List must contain at least one grant.';
      const serviceSpy = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      serviceSpy.addGrantsToList.and.returnValue(of({
        grantsAdded: 2,
        listCode: '202608',
        listId: 55
      } as any));
      const navigateToListSpy = spyOn(component, 'navigateToList');

      component.saveToList();

      expect(component.saveToListErrorMessage).toBe('');
      expect(modalRefSpy.close).toHaveBeenCalled();
      expect(component.selectedRows.size).toBe(0);
      expect(navigateToListSpy).toHaveBeenCalledWith('202608', jasmine.any(String), 55);
    });

    it('clears the modal error when reopened or cancelled', () => {
      component.saveToListErrorMessage = 'A Funding List must contain at least one grant.';

      component.addSelectedToList();
      expect(component.saveToListErrorMessage).toBe('');

      component.saveToListErrorMessage = 'A Funding List must contain at least one grant.';
      component.cancelModal();

      expect(component.saveToListErrorMessage).toBe('');
      expect(modalRefSpy.dismiss).toHaveBeenCalled();
    });
  });

  describe('Original/Amendment batch feedback (FS-2411)', () => {
    const pairs = [
      { originalGrantNumber: '1R01CA000001-01', amendmentGrantNumber: '1R01CA000001-01A1' },
      { originalGrantNumber: '<b>Original</b>', amendmentGrantNumber: '<img src=x onerror=alert(1)>' }
    ];
    const messages = pairs.map(pair =>
      'The following applications were not added because an Original and Amendment application for the same grant cannot be included in the same Funding List: '
      + `${pair.originalGrantNumber} and ${pair.amendmentGrantNumber}.`);
    const rejection = {
      reasonCode: 'ORIGINAL_AMENDMENT_BATCH_CONFLICT',
      grantsAdded: 0,
      message: 'A Funding List must contain at least one grant.',
      originalAmendmentConflicts: pairs
    };
    let service: jasmine.SpyObj<FundingSubmissionsService>;
    let addGrants: jasmine.Spy<(body: FundingSubmissionAddGrantsToListRequestDto) => Observable<FundingSubmissionAddGrantsToListResultDto>>;
    let router: jasmine.SpyObj<Router>;

    beforeEach(() => {
      service = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      addGrants = service.addGrantsToList as unknown as typeof addGrants;
      router = TestBed.inject(Router) as jasmine.SpyObj<Router>;
      component.selectedDate = '202608';
      for (let id = 1; id <= 5; id++) {
        component.selectedRows.set(id, { applId: id });
      }
      component.grantList = [{ applId: 1, selected: true }] as any;
      (component as any).modalRef = modalRefSpy;
    });

    function renderModal() {
      const view = (component as any).addToListModalRef.createEmbeddedView({});
      view.detectChanges();
      const host = document.createElement('div');
      view.rootNodes.forEach((node: Node) => host.appendChild(node));
      return { host, view };
    }

    it('shows the generic count plus all exact pair messages and transports them to the found list', () => {
      service.addGrantsToList.and.returnValue(of({
        grantsAdded: 1, listCode: '202608', listId: 55, originalAmendmentConflicts: pairs
      }) as any);
      service.searchLists.and.returnValue(of({ data: [{ listId: 55 }] }) as any);

      component.saveToList();
      fixture.detectChanges();

      expect(component.saveSuccessMessage).toBe('Success! 1 out of 5 were successfully added to the list.');
      expect(component.originalAmendmentConflictMessages).toEqual(messages);
      expect(router.navigate).toHaveBeenCalledWith(['/funding-submissions/search'], {
        queryParams: { listId: 55, from: 'create' },
        state: { successMessage: component.saveSuccessMessage, originalAmendmentConflictMessages: messages, advancedDocStageRejectionMessages: [] }
      });
      expect(modalRefSpy.close).toHaveBeenCalled();
      expect(component.selectedRows.size).toBe(0);
      const host: HTMLElement = fixture.nativeElement;
      expect(Array.from(host.querySelectorAll('.alert-success li')).map(li => li.textContent)).toEqual(messages);
      expect(host.querySelector('.alert-success b')).toBeNull();
      expect(host.querySelector('.alert-success img')).toBeNull();
    });

    [
      { name: 'empty search result', result: of({ data: [] }) },
      { name: 'failed list lookup', result: throwError(() => ({ status: 500 })) }
    ].forEach(testCase => {
      it(`retains every message on the ${testCase.name} fallback`, () => {
        service.addGrantsToList.and.returnValue(of({
          grantsAdded: 1, listCode: '202608', listId: 55, originalAmendmentConflicts: pairs
        }) as any);
        service.searchLists.and.returnValue(testCase.result as any);

        component.saveToList();

        expect(router.navigate).toHaveBeenCalledWith(['/funding-submissions/search'], {
          queryParams: { listId: 55, from: 'create' },
          state: { successMessage: component.saveSuccessMessage, originalAmendmentConflictMessages: messages, advancedDocStageRejectionMessages: [] }
        });
      });
    });

    it('retains all feedback on direct listId navigation without a selection code', () => {
      component.selectedDate = '';
      service.addGrantsToList.and.returnValue(of({
        grantsAdded: 1, listId: 55, originalAmendmentConflicts: pairs
      }) as any);

      component.saveToList();

      expect(service.searchLists).not.toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/funding-submissions/search'], {
        queryParams: { listId: 55, from: 'create' },
        state: { successMessage: component.saveSuccessMessage, originalAmendmentConflictMessages: messages, advancedDocStageRejectionMessages: [] }
      });
    });

    [4, 5].forEach(requestCount => {
      it(`keeps a recognized pair-aware 400 open with all messages for ${requestCount} selected candidates`, () => {
        if (requestCount === 4) component.selectedRows.delete(5);
        const selectedBefore = new Map(component.selectedRows);
        service.addGrantsToList.and.returnValue(throwError(() => ({ status: 400, error: rejection })));

        component.saveToList();
        const { host, view } = renderModal();

        expect(component.saveRejectedSummaryMessage).toBe(`0 out of ${requestCount} were added to the list.`);
        expect(component.saveSuccessMessage).toBe('');
        expect(host.textContent).not.toContain('Success!');
        expect(host.textContent).toContain(component.saveRejectedSummaryMessage);
        expect(Array.from(host.querySelectorAll('li')).map(li => li.textContent)).toEqual(messages);
        expect(host.textContent).toContain(rejection.message);
        expect(host.querySelector('img')).toBeNull();
        expect(host.textContent).toContain('<b>Original</b>');
        expect(modalRefSpy.close).not.toHaveBeenCalled();
        expect(modalRefSpy.dismiss).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
        expect(component.selectedRows).toEqual(selectedBefore);
        expect((component.grantList[0] as any).selected).toBeTrue();
        expect(component.selectedDate).toBe('202608');
        expect(TestBed.inject(LoaderService).hide).toHaveBeenCalled();
        view.destroy();
      });
    });

    const malformedPayloads: unknown[] = [
      null, 'untrusted message', {},
      { ...rejection, reasonCode: 'UNKNOWN' },
      { ...rejection, grantsAdded: 1 },
      { ...rejection, grantsAdded: '0' },
      { ...rejection, message: 'Untrusted backend detail' },
      { ...rejection, originalAmendmentConflicts: [] },
      { ...rejection, originalAmendmentConflicts: null },
      { ...rejection, originalAmendmentConflicts: {} },
      { ...rejection, originalAmendmentConflicts: [null] },
      { ...rejection, originalAmendmentConflicts: [{ originalGrantNumber: 'original' }] },
      { ...rejection, originalAmendmentConflicts: [pairs[0], { originalGrantNumber: 7, amendmentGrantNumber: 'A1' }] },
      { ...rejection, originalAmendmentConflicts: [{ originalGrantNumber: 'original', amendmentGrantNumber: false }] }
    ];
    malformedPayloads.forEach((payload, index) => {
      it(`uses the safe fallback for malformed pair payload ${index + 1}`, () => {
        component.originalAmendmentConflictMessages = ['stale'];
        component.saveRejectedSummaryMessage = 'stale';
        service.addGrantsToList.and.returnValue(throwError(() => ({ status: 400, error: payload })));

        component.saveToList();

        expect(component.saveToListErrorMessage).toBe('Something unexpected has happened, please contact tech support at tech-support@example.test.');
        expect(component.originalAmendmentConflictMessages).toEqual([]);
        expect(component.saveRejectedSummaryMessage).toBe('');
        expect(component.selectedRows.size).toBe(5);
        expect(router.navigate).not.toHaveBeenCalled();
      });
    });

    it('does not recognize the pair payload on an unrelated HTTP status', () => {
      service.addGrantsToList.and.returnValue(throwError(() => ({ status: 409, error: rejection })));
      component.saveToList();
      expect(component.originalAmendmentConflictMessages).toEqual([]);
      expect(component.saveRejectedSummaryMessage).toBe('');
      expect(component.saveToListErrorMessage).toContain('The selected grants could not be added');
    });

    [undefined, []].forEach(noConflicts => {
      it(`clears stale pair feedback on a no-conflict success (${noConflicts ? 'empty' : 'absent'})`, () => {
        component.originalAmendmentConflictMessages = messages;
        component.saveRejectedSummaryMessage = 'stale';
        service.addGrantsToList.and.returnValue(of({
          grantsAdded: 5, listId: 55, originalAmendmentConflicts: noConflicts
        }) as any);
        service.searchLists.and.returnValue(of({ data: [{ listId: 55 }] }) as any);

        component.saveToList();

        expect(component.originalAmendmentConflictMessages).toEqual([]);
        expect(component.saveRejectedSummaryMessage).toBe('');
        expect(component.saveSuccessMessage).toBe('Success! 5 out of 5 were successfully added to the list.');
        expect(router.navigate.calls.mostRecent().args[1].state['originalAmendmentConflictMessages']).toEqual([]);
      });
    });

    it('keeps the modal open with conflicts and no success for an existing-list zero-add result', () => {
      service.addGrantsToList.and.returnValue(of({
        grantsAdded: 0, listCode: '202608', listId: 55, originalAmendmentConflicts: pairs
      }) as any);
      service.searchLists.and.returnValue(of({ data: [{ listId: 55 }] }) as any);
      component.saveToList();
      expect(component.saveSuccessMessage).toBe('');
      expect(component.originalAmendmentConflictMessages).toEqual(messages);
      expect(component.saveRejectedSummaryMessage).toBe('0 out of 5 were added to the list.');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('transports partial success, existing grants, pair conflicts and advanced review rejections together', () => {
      const result = {
        grantsAdded: 1, grantsAlreadyInList: 1, listCode: '202608', listId: 55,
        originalAmendmentConflicts: pairs,
        advancedDocStageRejections: [
          { applId: 12, fullGrantNum: '<img src=x>', reviewStatusCode: 'OEFIA_REVIEW' },
          { applId: 13, fullGrantNum: null, reviewStatusCode: 'DIRECTOR_REVIEW' }
        ]
      };
      addGrants.and.returnValue(of(result));
      service.searchLists.and.returnValue(throwError(() => ({ status: 500 })));
      component.saveToList();
      expect(component.saveSuccessMessage).toBe('Success! 1 out of 5 were successfully added to the list. 1 already in the list.');
      expect(component.advancedDocStageRejectionMessages).toEqual([
        '<img src=x> was not added because its DOC is in review (OEFIA_REVIEW).',
        'Application ID 13 was not added because its DOC is in review (DIRECTOR_REVIEW).'
      ]);
      expect(router.navigate).toHaveBeenCalledWith(['/funding-submissions/search'], {
        queryParams: { listId: 55, from: 'create' },
        state: {
          successMessage: component.saveSuccessMessage,
          originalAmendmentConflictMessages: messages,
          advancedDocStageRejectionMessages: component.advancedDocStageRejectionMessages
        }
      });
    });

    it('transports advanced review rejections when navigating directly by list ID', () => {
      component.selectedDate = '';
      const result = {
        grantsAdded: 1, listId: 55,
        advancedDocStageRejections: [{ applId: 4, fullGrantNum: 'Grant 4', reviewStatusCode: 'OEFIA' }]
      };
      addGrants.and.returnValue(of(result));
      component.saveToList();
      expect(service.searchLists).not.toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/funding-submissions/search'], {
        queryParams: { listId: 55, from: 'create' },
        state: {
          successMessage: component.saveSuccessMessage,
          originalAmendmentConflictMessages: [],
          advancedDocStageRejectionMessages: ['Grant 4 was not added because its DOC is in review (OEFIA).']
        }
      });
    });

    it('shows all rejections on zero additions without closing the modal or clearing selection', () => {
      addGrants.and.returnValue(of({
        grantsAdded: 0, grantsAlreadyInList: 1, listId: 55, originalAmendmentConflicts: pairs,
        advancedDocStageRejections: [{ applId: 3, fullGrantNum: '<b>Grant</b>', reviewStatusCode: 'OEFIA' }]
      }));
      component.saveToList();
      const { host, view } = renderModal();
      expect(component.saveRejectedSummaryMessage).toBe('0 out of 5 were added to the list. 1 already in the list.');
      expect(host.textContent).toContain('<b>Grant</b> was not added');
      expect(host.querySelector('b')).toBeNull();
      expect(host.textContent).toContain(messages[0]);
      expect(host.textContent).not.toContain('Success!');
      expect(component.selectedRows.size).toBe(5);
      expect(router.navigate).not.toHaveBeenCalled();
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      view.destroy();
    });

    it('does not claim success when the server omits the added count', () => {
      addGrants.and.returnValue(of({ listId: 55 }));
      component.saveToList();
      expect(component.saveSuccessMessage).toBe('');
      expect(component.saveRejectedSummaryMessage).toBe('No grants were reported as added to the list.');
      expect(modalRefSpy.close).not.toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('clears stale advanced feedback and tolerates an absent or malformed new field', () => {
      component.advancedDocStageRejectionMessages = ['stale'];
      addGrants.and.returnValue(of({ grantsAdded: 0, listId: 55 }));
      component.saveToList();
      expect(component.advancedDocStageRejectionMessages).toEqual([]);
      const malformed = { grantsAdded: 0, advancedDocStageRejections: [null] };
      addGrants.and.returnValue(of(malformed));
      component.saveToList();
      expect(component.advancedDocStageRejectionMessages).toEqual(['A grant could not be added because its DOC is in advanced review.']);
    });
  });

  it('binds the PrevScr column to previousScoreDisplay', () => {
    const previousScoreColumn = component.dtOptions.columns.find((column: any) => column.title === 'PrevScr');

    expect(previousScoreColumn).toBeTruthy();
    expect(previousScoreColumn.data).toBe('previousScoreDisplay');
    expect(previousScoreColumn.defaultContent).toBe('');
  });

  it('places CA and IMPAC II Status directly after PD in the grid and export sequence', () => {
    const columns = component.dtOptions.columns as any[];
    const titles = columns.slice(1).map((column: any) => column.title);

    expect(titles).toEqual([
      'Grant Number',
      'PI',
      'Institution',
      'PD',
      'CA',
      'IMPAC II Status',
      'Project Title',
      'DOC',
      'NCAB',
      'NOFO',
      'NOSI',
      'Pctl',
      'PriScr',
      'PrevScr',
      'PI Req. Total',
      'Exists in List',
      'ESI'
    ]);
    expect(columns[5].data).toBe('cancerActivity');
    expect(columns[6].data).toBe('impacStatusDescrip');

    const exportButton = component.dtOptions.buttons.find((button: any) => button.extend === 'excel');
    expect(exportButton.exportOptions.columns).toEqual(Array.from({ length: 17 }, (_, index) => index + 1));
  });

  it('displays the Exists in List name while keeping code-based navigation and selectability', () => {
    const column = (component.dtOptions.columns as any[]).find((col: any) => col.title === 'Exists in List');
    expect(column.data).toBe('existsInListName');
    expect(column.defaultContent).toBe('');

    const navigateToListSpy = spyOn(component, 'navigateToList');
    const row = { applId: 7, existsInListSelectionDate: '9-MAY', existsInListName: 'May 19th Selection' };
    const view = component.existsInListRenderer.createEmbeddedView({ adtData: row });
    view.detectChanges();
    const link = view.rootNodes.find((node: any) => node.tagName === 'A') as HTMLAnchorElement;

    expect(link.textContent.trim()).toBe('May 19th Selection');
    link.click();
    expect(navigateToListSpy).toHaveBeenCalledWith('9-MAY');
    expect((component as any).isRowSelectable(row)).toBeFalse();
    view.destroy();

    const emptyView = component.existsInListRenderer.createEmbeddedView({ adtData: { applId: 8 } });
    emptyView.detectChanges();
    expect(emptyView.rootNodes.some((node: any) => node.tagName === 'A')).toBeFalse();
    emptyView.destroy();
  });

  describe('row checkbox: disabled state + tooltip (isRowSelectable / rowCallback)', () => {
    it('a grant with checkboxDisabled=true is not selectable', () => {
      expect((component as any).isRowSelectable({ applId: 1, checkboxDisabled: true })).toBeFalse();
    });

    it('a grant already in a list (existsInListSelectionDate set) is not selectable', () => {
      expect((component as any).isRowSelectable({ applId: 1, existsInListSelectionDate: 'LIST-A' })).toBeFalse();
    });

    it('a grant with neither flag set is selectable', () => {
      expect((component as any).isRowSelectable({ applId: 1, checkboxDisabled: false })).toBeTrue();
    });

    it('rowCallback adds the "disabled" class and the "Already exists in a list." tooltip for a disabled row', () => {
      const jq = fakeJq();
      (window as any).$ = jasmine.createSpy('$').and.returnValue(jq);

      const data = { applId: 42, checkboxDisabled: true, selected: false };
      component.dtOptions.rowCallback(fakeRowNode(), data);

      expect(jq.removeClass).toHaveBeenCalledWith('selected');
      expect(jq.addClass).toHaveBeenCalledWith('disabled');
      expect(jq.attr).toHaveBeenCalledWith('title', 'Already exists in a list.');
      expect(data.selected).toBeFalse();
      expect(component.selectedRows.has(42)).toBeFalse();
    });

    it('rowCallback does NOT wire a click handler for a disabled row (checkbox stays inert)', () => {
      const jq = fakeJq();
      (window as any).$ = jasmine.createSpy('$').and.returnValue(jq);

      component.dtOptions.rowCallback(fakeRowNode(), { applId: 42, checkboxDisabled: true });

      expect(jq.on).not.toHaveBeenCalled();
    });

    it('rowCallback clears the disabled class/tooltip and wires a working click handler for an enabled row', () => {
      const jq = fakeJq();
      (window as any).$ = jasmine.createSpy('$').and.returnValue(jq);

      const data = { applId: 7, checkboxDisabled: false, selected: false };
      component.dtOptions.rowCallback(fakeRowNode(), data);

      expect(jq.removeClass).toHaveBeenCalledWith('disabled');
      expect(jq.removeAttr).toHaveBeenCalledWith('title');
      expect(jq.on).toHaveBeenCalledWith('click', jasmine.any(Function));

      // Simulate a click: selects the row.
      jq._trigger('click');
      expect(data.selected).toBeTrue();
      expect(component.selectedRows.has(7)).toBeTrue();
      expect(jq.toggleClass).toHaveBeenCalledWith('selected', true);

      // Click again: deselects the row.
      jq._trigger('click');
      expect(data.selected).toBeFalse();
      expect(component.selectedRows.has(7)).toBeFalse();
      expect(jq.toggleClass).toHaveBeenCalledWith('selected', false);
    });
  });

  describe('header checkbox: select/deselect all enabled rows on the current page (applySelectAllToggle)', () => {
    it('selects every enabled row on the page and leaves disabled rows untouched', () => {
      const pageData = [
        { applId: 1, checkboxDisabled: false, selected: false },
        { applId: 2, checkboxDisabled: true, selected: undefined },
        { applId: 3, existsInListSelectionDate: '2026-01-01', selected: undefined }
      ];

      const nowSelected = (component as any).applySelectAllToggle(pageData);

      expect(nowSelected).toBeTrue();
      expect(pageData[0].selected).toBeTrue();
      expect(component.selectedRows.has(1)).toBeTrue();

      // Disabled rows must not be touched by the header checkbox at all.
      expect(pageData[1].selected).toBeUndefined();
      expect(pageData[2].selected).toBeUndefined();
      expect(component.selectedRows.has(2)).toBeFalse();
      expect(component.selectedRows.has(3)).toBeFalse();
    });

    it('deselects every enabled row on the page when all are already selected (toggle back off)', () => {
      const pageData = [
        { applId: 1, checkboxDisabled: false, selected: false },
        { applId: 2, checkboxDisabled: true, selected: false }
      ];

      (component as any).applySelectAllToggle(pageData); // select all enabled rows
      const nowSelected = (component as any).applySelectAllToggle(pageData); // toggle back off

      expect(nowSelected).toBeFalse();
      expect(pageData[0].selected).toBeFalse();
      expect(component.selectedRows.has(1)).toBeFalse();
    });

    it('only considers rows on the given (current) page — a selection elsewhere does not affect allDataSelected() for this page', () => {
      const otherPageRow = { applId: 99, checkboxDisabled: false };
      component.selectedRows.set(99, otherPageRow as any);

      const currentPageData = [{ applId: 1, checkboxDisabled: false, selected: false }];
      expect(component.allDataSelected(currentPageData)).toBeFalse();

      (component as any).applySelectAllToggle(currentPageData);
      expect(component.allDataSelected(currentPageData)).toBeTrue();
      // The other page's selection is untouched either way.
      expect(component.selectedRows.has(99)).toBeTrue();
    });
  });

  // FS-2026: the Grant Search export must reproduce the live grid's sort by sending the current
  // business filters together with the retained normalized columns[] and order[].
  describe('Grant Search export retains live sort context (FS-2026)', () => {
    let httpSpy: jasmine.SpyObj<HttpClient>;
    let loaderSpy: jasmine.SpyObj<LoaderService>;
    let loggerSpy: jasmine.SpyObj<NGXLogger>;
    let fundingSvc: jasmine.SpyObj<FundingSubmissionsService>;

    beforeEach(() => {
      httpSpy = TestBed.inject(HttpClient) as jasmine.SpyObj<HttpClient>;
      loaderSpy = TestBed.inject(LoaderService) as jasmine.SpyObj<LoaderService>;
      loggerSpy = TestBed.inject(NGXLogger) as jasmine.SpyObj<NGXLogger>;
      fundingSvc = TestBed.inject(FundingSubmissionsService) as jasmine.SpyObj<FundingSubmissionsService>;
      component.showResults = true;
    });

    it('ajaxCall normalizes columns[].search.regex and retains the current columns[] and order[]', () => {
      fundingSvc.searchGrants.and.returnValue(of({ recordsTotal: 0, recordsFiltered: 0, data: [] }) as any);
      const params = {
        draw: 3,
        columns: [
          { data: 'grantNumber', search: { value: '', regex: 'true' } },
          { data: 'pi', search: { value: 'x', regex: false } }
        ],
        order: [{ column: 2, dir: 'asc' }, { column: 1, dir: 'desc' }],
        start: 0,
        length: 25,
        search: { value: '', regex: false }
      };

      component.ajaxCall(component, params, () => { /* noop */ });

      expect((component as any).latestColumns).toEqual([
        { data: 'grantNumber', search: { value: '', regex: true } },
        { data: 'pi', search: { value: 'x', regex: false } }
      ]);
      expect((component as any).latestOrder).toEqual([{ column: 2, dir: 'asc' }, { column: 1, dir: 'desc' }]);
      const searchBody = fundingSvc.searchGrants.calls.mostRecent().args[0] as any;
      expect(searchBody.columns).toEqual((component as any).latestColumns);
      expect(searchBody.order).toEqual((component as any).latestOrder);
    });

    it('export posts the business filters + retained columns/order (multi-column, in sequence) with start=0, length=-1', () => {
      (component as any).searchCriteria = { grantType: 'R01', icCode: 'CA' };
      (component as any).latestColumns = [{ data: 'grantNumber', search: { value: '', regex: false } }];
      (component as any).latestOrder = [{ column: 2, dir: 'asc' }, { column: 1, dir: 'desc' }];
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      const anchor = { click: jasmine.createSpy('click'), download: '', href: '' } as any;
      spyOn(document, 'createElement').and.returnValue(anchor);

      component.exportGrantSearchResults();

      expect(loaderSpy.show).toHaveBeenCalled();
      expect(httpSpy.post).toHaveBeenCalledWith(
        '/i2efsws/api/v1/funding-submissions/grants/export',
        {
          grantType: 'R01',
          icCode: 'CA',
          columns: [{ data: 'grantNumber', search: { value: '', regex: false } }],
          order: [{ column: 2, dir: 'asc' }, { column: 1, dir: 'desc' }],
          start: 0,
          length: -1
        },
        jasmine.objectContaining({ responseType: 'arraybuffer' as any })
      );
      expect(loaderSpy.hide).toHaveBeenCalled();
      expect(anchor.download).toBe('funding_submissions_grants_result_all.xls');
      expect(anchor.click).toHaveBeenCalled();
    });

    it('does not mutate searchCriteria or the retained columns/order arrays while building the export request', () => {
      const criteria = { grantType: 'R01' };
      const columns = [{ data: 'grantNumber', search: { value: '', regex: false } }];
      const order = [{ column: 2, dir: 'asc' }];
      (component as any).searchCriteria = criteria;
      (component as any).latestColumns = columns;
      (component as any).latestOrder = order;
      httpSpy.post.and.returnValue(of(new ArrayBuffer(8)));
      spyOn(window.URL, 'createObjectURL').and.returnValue('blob:test');
      spyOn(document, 'createElement').and.returnValue({ click: () => {}, download: '', href: '' } as any);

      component.exportGrantSearchResults();

      expect(criteria).toEqual({ grantType: 'R01' });
      expect((criteria as any).start).toBeUndefined();
      expect((criteria as any).length).toBeUndefined();
      expect(columns).toEqual([{ data: 'grantNumber', search: { value: '', regex: false } }]);
      expect(order).toEqual([{ column: 2, dir: 'asc' }]);
    });

    it('hides the loader and logs when the HTTP export fails', () => {
      const error = new Error('boom');
      httpSpy.post.and.returnValue(throwError(() => error));

      component.exportGrantSearchResults();

      expect(loaderSpy.show).toHaveBeenCalled();
      expect(loaderSpy.hide).toHaveBeenCalled();
      expect(loggerSpy.error).toHaveBeenCalledWith('Grant search export failed', error);
    });
  });
});
