import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterTestingModule } from '@angular/router/testing';
import { HttpClient } from '@angular/common/http';
import { EMPTY, Observable, of, Subject, throwError } from 'rxjs';
import { NGXLogger } from 'ngx-logger';
import { NgbModal, NgbTooltipModule } from '@ng-bootstrap/ng-bootstrap';
import { NgSelectModule } from '@ng-select/ng-select';
import { AppPropertiesService, LoaderService } from '@cbiit/i2ecui-lib';
import {
  FundingSubmJustificationDto, FundingSubmListStatusHistoryDto, FundingSubmissionBulkEditRequestDto,
  FundingSubmissionDocPayDefaultsDto, FundingSubmissionListDetailDto, FundingSubmissionListGrantDto,
  FundingSubmissionRemoveGrantsFromListResultDto, FundingSubmissionsService
} from '@cbiit/i2efsws-lib';

import { AppUserSessionService } from '../../service/app-user-session.service';
import { roleNames } from '../../service/role-names';
import { DocumentService } from '../../service/document.service';
import { FundingSubmDropdownLookupService } from '../funding-subm-dropdown-lookup.service';
import { FUNDING_WRITE_RECOVERY_STORAGE, FundingWriteRecoveryService } from '../funding-write-recovery.service';
import { FundingSaveProgressService } from '../funding-save-progress.service';
import { MemoryStorage } from '../testing/memory-storage';
import { installDataTables } from '../testing/install-datatables';
import { UserSelectChangeDirective } from '../user-select-change.directive';
import { GrantDetailComponent } from './grant-detail/grant-detail.component';
import { SearchListsComponent } from './search-lists.component';

interface FundingServiceStub {
  getJustification(listId: number, applId: number): Observable<FundingSubmJustificationDto>;
  getDocPriorityOptions(listId: number, applId: number): Observable<number[]>;
  getDocPayDefaults(listId: number, applIds: number[]): Observable<FundingSubmissionDocPayDefaultsDto[]>;
  getBudgetCategoryOptions(applId: number): Observable<Array<{ code: string; name: string }>>;
  getListDetail(listId: number): Observable<FundingSubmissionListDetailDto>;
  getListStatusHistory(listId: number): Observable<FundingSubmListStatusHistoryDto[]>;
  bulkUpdateListGrants(body: FundingSubmissionBulkEditRequestDto, listId: number): Observable<number>;
  removeGrantsFromList(listId: number, applIds: number[]): Observable<FundingSubmissionRemoveGrantsFromListResultDto>;
  saveJustificationForm(...args: unknown[]): Observable<unknown>;
}

describe('FS-2516 same-page DOC Priority resequencing', () => {
  let pageFixture: ComponentFixture<SearchListsComponent>;
  let page: SearchListsComponent;
  let funding: jasmine.SpyObj<FundingServiceStub>;
  let storage: MemoryStorage;
  let serverGrants: FundingSubmissionListGrantDto[];
  let serverDocs: FundingSubmissionListDetailDto['docs'];
  let detailFixtures: ComponentFixture<GrantDetailComponent>[];
  let order: jasmine.Spy;
  let currentOrder: Array<Array<string | number>>;

  function grant(applId: number, priority: number | null, overrides: Partial<FundingSubmissionListGrantDto> = {})
    : FundingSubmissionListGrantDto {
    return {
      applId, grantNumber: `GRANT-${applId}`, doc: 'DCB', docDecision: 'Pay', docPriority: priority,
      docRecommendedAmount: 90000, docRecommendedReductionPct: 10, originalRequestedTotal: 100000,
      budgetCategoryCode: 'R01R37', docNciSelection: 'DOC', annualFundingR01: 'No', annualOrMyf: 'MYF',
      docNotes: 'Stored note', oefiaNotes: '', addedByGroup: 'OEFIA', ...overrides
    };
  }

  function listDetail(): FundingSubmissionListDetailDto {
    return { grants: serverGrants.map(row => ({ ...row })), docs: serverDocs, currentStatusDescrip: 'DOC Review' };
  }

  function openEditor(row: FundingSubmissionListGrantDto): GrantDetailComponent {
    const fixture = TestBed.createComponent(GrantDetailComponent);
    detailFixtures.push(fixture);
    const detail = fixture.componentInstance;
    detail.data = row;
    detail.listId = page.listId;
    detail.priorityCoordinator = (page as any).priorityCoordinator;
    (page as any).detailComponentsByApplId.set(row.applId, {
      instance: detail,
      changeDetectorRef: fixture.changeDetectorRef,
      location: { nativeElement: fixture.nativeElement },
      destroy: () => fixture.destroy()
    });
    fixture.detectChanges();
    detail.onEdit();
    expect(detail.isEditMode).toBeTrue();
    return detail;
  }

  function seedRows(rows: FundingSubmissionListGrantDto[]): void {
    serverGrants = rows.map(row => ({ ...row }));
    (page as any).cachedGrants = rows;
  }

  function movedRows(): FundingSubmissionListGrantDto[] {
    return [grant(100, 2), grant(200, 3), grant(300, 1)];
  }

  beforeEach(async () => {
    detailFixtures = [];
    serverDocs = undefined;
    storage = new MemoryStorage();
    funding = jasmine.createSpyObj('FundingSubmissionsService', [
      'getJustification', 'getDocPriorityOptions', 'getDocPayDefaults', 'getListDetail',
      'getListStatusHistory', 'bulkUpdateListGrants', 'removeGrantsFromList', 'getBudgetCategoryOptions',
      'saveJustificationForm'
    ]);
    funding.getBudgetCategoryOptions.and.returnValue(of([{ code: 'R01R37', name: 'R01/R37' }]));
    funding.getJustification.and.returnValue(of({ justificationText: '' }));
    funding.getDocPriorityOptions.and.returnValue(of([1, 2, 3, 4, 5]));
    funding.getListDetail.and.callFake(() => of(listDetail()));
    funding.getListStatusHistory.and.returnValue(of([]));
    funding.bulkUpdateListGrants.and.returnValue(of(1));
    const dropdowns = jasmine.createSpyObj('FundingSubmDropdownLookupService', [
      'getDocDecisions', 'getAnnualFundingR01Options', 'getAnnualOrMyfOptions',
      'getBudgetCategories', 'getDocNciSelections'
    ]);
    dropdowns.getDocDecisions.and.returnValue(of([
      { id: 'Pay', text: 'Pay' }, { id: 'Do Not Pay', text: 'Do Not Pay' }
    ]));
    dropdowns.getAnnualFundingR01Options.and.returnValue(of([]));
    dropdowns.getAnnualOrMyfOptions.and.returnValue(of([]));
    dropdowns.getBudgetCategories.and.returnValue(of([]));
    dropdowns.getDocNciSelections.and.returnValue(of([]));
    const user = jasmine.createSpyObj('AppUserSessionService', [
      'hasRole', 'getDocFundingSubmissionCoordinatorDocAbbrevs'
    ]);
    user.hasRole.and.callFake(role => role === roleNames.DOC_FUNDING_LIST_COR);
    user.getDocFundingSubmissionCoordinatorDocAbbrevs.and.returnValue(['DCB']);
    const properties = jasmine.createSpyObj('AppPropertiesService', ['getProperty']);
    properties.getProperty.and.returnValue('http://example/');

    await TestBed.configureTestingModule({
      imports: [FormsModule, RouterTestingModule, NgSelectModule, NgbTooltipModule],
      declarations: [SearchListsComponent, GrantDetailComponent, UserSelectChangeDirective],
      schemas: [NO_ERRORS_SCHEMA],
      providers: [
        { provide: FundingSubmissionsService, useValue: funding },
        { provide: FundingSubmDropdownLookupService, useValue: dropdowns },
        { provide: AppUserSessionService, useValue: user },
        { provide: AppPropertiesService, useValue: properties },
        { provide: LoaderService, useValue: jasmine.createSpyObj('LoaderService', ['show', 'hide']) },
        { provide: DocumentService, useValue: jasmine.createSpyObj('DocumentService', ['downloadById']) },
        { provide: HttpClient, useValue: jasmine.createSpyObj('HttpClient', ['post']) },
        { provide: NgbModal, useValue: jasmine.createSpyObj('NgbModal', ['open']) },
        { provide: NGXLogger, useValue: jasmine.createSpyObj('NGXLogger', ['debug', 'error', 'warn']) },
        { provide: FUNDING_WRITE_RECOVERY_STORAGE, useValue: storage }
      ]
    }).compileComponents();

    pageFixture = TestBed.createComponent(SearchListsComponent);
    page = pageFixture.componentInstance;
    page.listId = 42;
    page.dtOptions.columns = [
      { data: 'applId' }, { data: 'doc' }, { data: 'grantNumber' }, { data: 'docPriority' }
    ];
    currentOrder = [[2, 'desc']];
    order = jasmine.createSpy('order').and.callFake(value => { currentOrder = value; });
    const rowsApi = {
      every: (callback: (this: { data: () => FundingSubmissionListGrantDto }) => void) => {
        ((page as any).cachedGrants as FundingSubmissionListGrantDto[])
          .forEach(row => callback.call({ data: () => row }));
      },
      invalidate: () => rowsApi,
      draw: jasmine.createSpy('draw')
    };
    page.dtElement = {
      dtInstance: Promise.resolve({ order, rows: () => rowsApi, ajax: { reload: jasmine.createSpy('reload') } })
    } as any;
  });

  afterEach(() => {
    pageFixture.destroy();
    detailFixtures.forEach(fixture => fixture.destroy());
  });

  for (const outcome of ['saved', 'justification failure', 'justification refresh failure', 'recovery']) {
    it(`refreshes the FS-2712 card from 1/7 to 2/7 on ${outcome} without a card-only request`, fakeAsync(() => {
      (TestBed.inject(AppUserSessionService).hasRole as jasmine.Spy)
        .and.callFake(role => role === roleNames.OEFIA_CERTIFIER);
      const rows = Array.from({ length: 7 }, (_, index) => grant(100 + index, index + 1, {
        docNonId: 111, docDecision: index === 0 ? 'Pay' : 'Do Not Pay',
        docRecommendedAmount: index === 0 ? 90000 : null,
        docRecommendedReductionPct: index === 0 ? 10 : null,
        reviewStatusCode: index === 0 ? 'DIRECTORREVIEW' : 'OEFIAREVIEW',
        reviewStatus: index === 0 ? 'Under NCI Director Review' : 'Under OEFIA Review'
      }));
      seedRows(rows);
      page.docRecommendedTotal = 111222;
      serverDocs = [{ nonId: 111, currentStatusCode: 'DIRECTORREVIEW' }];
      (page as any).updateDocStatusCard(listDetail());
      const peer = openEditor(rows[2]);
      const editor = openEditor(rows[1]);
      const saved = jasmine.createSpy('saved');
      editor.saved.subscribe(saved);
      const destroy = spyOn(detailFixtures[1], 'destroy').and.callThrough();
      peer.formModel.docNotes = 'Unsaved peer notes';
      peer.onNotesModelChange('docNotes');
      peer.formModel.docDecision = 'Pay';
      funding.getDocPayDefaults.and.returnValue(of([{
        applId: 101, transitionEligible: true, budgetCategories: 'R01R37', docNciSelection: 'DOC',
        annualFundingR01: 'No', annualOrMyf: 'MYF', docPriority: '2', docRecAmt: 90000,
        docRecReductionPct: 10
      }]));
      editor.onUserSelectChange('docDecision', 'Pay');
      if (outcome.startsWith('justification')) {
        editor.formModel.justificationText = 'Pending justification';
        funding.saveJustificationForm.and.returnValue(outcome === 'justification failure'
          ? throwError(() => ({ status: 500 })) : of({}));
        if (outcome === 'justification refresh failure') {
          funding.getJustification.and.returnValue(throwError(() => ({ status: 500 })));
        }
      }
      if (outcome === 'recovery') {
        funding.bulkUpdateListGrants.and.returnValue(throwError(() => ({ status: 500 })));
      }
      const response = new Subject<FundingSubmissionListDetailDto>();
      funding.getListDetail.and.returnValue(response);

      expect(page.docStatusColumns[0][0].countDisplay).toBe('1/7');
      editor.onSave();
      expect(page.docStatusColumns[0][0].countDisplay).toBe('1/7');
      expect(page.docRecommendedTotal).toBe(111222);
      if (outcome === 'saved') {
        editor.formModel.docNotes = 'Newer unsaved notes';
        editor.onNotesModelChange('docNotes');
      }
      if (outcome === 'recovery') {
        editor.unknownOutcomeConfirmed = true;
        editor.recoverUnknownFunding();
      }
      serverGrants[1] = {
        ...serverGrants[1], docDecision: 'Pay', docRecommendedAmount: 73000, docRecommendedReductionPct: 27,
        reviewStatusCode: 'DIRECTORREVIEW', reviewStatus: 'Under NCI Director Review'
      };
      response.next({ ...listDetail(), totalDocRecAmt: 345678 });
      flushMicrotasks();

      expect(page.docStatusColumns[0][0].countDisplay).toBe('2/7');
      expect(page.docRecommendedTotal).toBe(345678);
      expect(editor.data.reviewStatusCode).toBe('DIRECTORREVIEW');
      expect(peer.formModel.docNotes).toBe('Unsaved peer notes');
      expect(peer.formModel.docDecision).toBe('Pay');
      expect(peer.isEditMode).toBeTrue();
      expect(destroy).not.toHaveBeenCalled();
      expect((page as any).detailComponentsByApplId.has(101)).toBeTrue();
      expect(funding.getListDetail).toHaveBeenCalledTimes(1);
      expect(funding.getListStatusHistory).not.toHaveBeenCalled();
      expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
      if (outcome === 'saved') {
        expect(editor.formModel.docNotes).toBe('Newer unsaved notes');
        expect(editor.isEditMode).toBeTrue();
      }
      if (outcome.startsWith('justification')) {
        expect(editor.justificationSaveError).toBeTruthy();
        expect(editor.saveSuccessMessage).toBeFalsy();
        expect(editor.isEditMode).toBeTrue();
        expect(saved).not.toHaveBeenCalled();
      }
    }));
  }

  it('rebases an untouched open priority and baseline while preserving notes and the later full-overwrite save', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const peer = openEditor(rows[1]);
    const mover = openEditor(rows[2]);
    const response = new Subject<FundingSubmissionListDetailDto>();
    funding.getListDetail.and.returnValue(response);
    peer.formModel.docNotes = 'Unsaved notes';
    peer.onNotesModelChange('docNotes');
    mover.onUserSelectChange('docPriority', '1');

    mover.onSave();
    peer.onSave();
    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
    expect(peer.prioritySaveBlocked).toBeTrue();
    const saveButton = Array.from(detailFixtures[0].nativeElement.querySelectorAll('button'))
      .find((button: HTMLButtonElement) => button.textContent.trim() === 'Save') as HTMLButtonElement;
    expect(saveButton.disabled).toBeTrue();

    serverGrants = movedRows();
    response.next(listDetail());
    flushMicrotasks();

    expect(peer.data.docPriority).toBe(3);
    expect(peer.formModel.docPriority).toBe('3');
    expect(peer.formModel.docNotes).toBe('Unsaved notes');
    expect(JSON.parse((peer as any).initialFundingSnapshot).docPriority).toBe('3');
    expect(JSON.parse((peer as any).initialFormSnapshot).docPriority).toBe('3');
    expect(peer.hasUnsavedChanges()).toBeTrue();
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);

    serverGrants[1].docNotes = 'Unsaved notes';
    funding.getListDetail.and.returnValue(of(listDetail()));
    peer.onSave();
    const secondRequest = funding.bulkUpdateListGrants.calls.mostRecent().args[0];
    expect(secondRequest.fields.docPriority).toBe('3');
    expect(secondRequest.fields.docNotes).toBe('Unsaved notes');
    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(2);
    flushMicrotasks();
  }));

  for (const timing of ['before', 'during']) {
    it(`preserves a genuine priority edit made ${timing} another grant's delayed readback`, fakeAsync(() => {
      const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
      seedRows(rows);
      const peer = openEditor(rows[1]);
      const mover = openEditor(rows[2]);
      const response = new Subject<FundingSubmissionListDetailDto>();
      funding.getListDetail.and.returnValue(response);
      if (timing === 'before') peer.onUserSelectChange('docPriority', '1');
      mover.onUserSelectChange('docPriority', '1');
      mover.onSave();
      if (timing === 'during') peer.onUserSelectChange('docPriority', '1');

      serverGrants = movedRows();
      response.next(listDetail());
      flushMicrotasks();

      expect(peer.data.docPriority).toBe(3);
      expect(peer.formModel.docPriority).toBe('1');
      expect(JSON.parse((peer as any).initialFundingSnapshot).docPriority).toBe('3');
      expect(peer.hasUnsavedChanges()).toBeTrue();
    }));
  }

  it('re-sorts a downward move using the configured DOC and priority column positions', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    page.dtOptions.columns = [{ data: 'doc' }, { data: 'grantNumber' }, { data: 'docPriority' }];
    const mover = openEditor(rows[0]);
    serverGrants = [grant(100, 3), grant(200, 1), grant(300, 2)];
    mover.onUserSelectChange('docPriority', '3');

    mover.onSave();
    flushMicrotasks();

    expect(currentOrder).toEqual([[0, 'asc'], [2, 'asc']]);
    expect(order).toHaveBeenCalledTimes(1);
  }));

  it('does not redraw a destroyed page when the DataTables instance resolves late', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    let resolveTable: (dt: any) => void;
    page.dtElement = { dtInstance: new Promise(resolve => { resolveTable = resolve; }) } as any;
    const mover = openEditor(rows[1]);
    serverGrants = [grant(100, 2), grant(200, 1)];
    mover.onUserSelectChange('docPriority', '1');
    mover.onSave();

    page.ngOnDestroy();
    resolveTable({ order, rows: jasmine.createSpy('rows') });
    flushMicrotasks();

    expect(order).not.toHaveBeenCalled();
  }));

  for (const previewState of ['in flight', 'already applied']) {
    it(`refreshes an ${previewState} AUTO preview after another grant is resequenced`, () => {
      const rows = [
        grant(100, 1), grant(200, null, { docDecision: 'Do Not Pay' }), grant(300, 3), grant(400, 2)
      ];
      seedRows(rows);
      const peer = openEditor(rows[1]);
      const mover = openEditor(rows[2]);
      const oldDefaults = new Subject<FundingSubmissionDocPayDefaultsDto[]>();
      const newDefaults = new Subject<FundingSubmissionDocPayDefaultsDto[]>();
      const defaults: FundingSubmissionDocPayDefaultsDto = {
        applId: 200, transitionEligible: true, budgetCategories: 'R01', docNciSelection: 'DOC',
        annualOrMyf: 'MYF', docPriority: '4', docRecAmt: 90000, docRecReductionPct: 10
      };
      funding.getDocPayDefaults.and.returnValues(oldDefaults, newDefaults);
      peer.onUserSelectChange('docDecision', 'Pay');
      if (previewState === 'already applied') oldDefaults.next([defaults]);
      expect(peer.docPayDefaultsLoading).toBe(previewState === 'in flight');
      serverGrants = [
        grant(100, 2), grant(200, null, { docDecision: 'Do Not Pay' }), grant(300, 1), grant(400, 3)
      ];
      mover.onUserSelectChange('docPriority', '1');

      mover.onSave();
      expect(funding.getDocPayDefaults).toHaveBeenCalledTimes(2);
      oldDefaults.next([{ ...defaults, docPriority: '5' }]);
      expect(peer.formModel.docPriority).toBeNull();
      newDefaults.next([defaults]);

      expect(peer.formModel.docPriority).toBe('4');
      expect((peer as any).provenance.intent(200).priorityMode).toBe('AUTO');
      expect(peer.docPayDefaultsLoading).toBeFalse();
    });
  }

  it('does not disturb an AUTO preview when another grant only saves notes', () => {
    const rows = [grant(100, 1), grant(200, null, { docDecision: 'Do Not Pay' })];
    seedRows(rows);
    const peer = openEditor(rows[1]);
    const notesEditor = openEditor(rows[0]);
    const defaults = new Subject<FundingSubmissionDocPayDefaultsDto[]>();
    funding.getDocPayDefaults.and.returnValue(defaults);
    peer.onUserSelectChange('docDecision', 'Pay');
    defaults.next([{
      applId: 200, transitionEligible: true, budgetCategories: 'R01', docNciSelection: 'DOC',
      annualOrMyf: 'MYF', docPriority: '2', docRecAmt: 90000, docRecReductionPct: 10
    }]);
    notesEditor.formModel.docNotes = 'Updated notes';
    serverGrants[0].docNotes = 'Updated notes';

    notesEditor.onSave();

    expect(funding.getDocPayDefaults).toHaveBeenCalledTimes(1);
    expect(peer.formModel.docPriority).toBe('2');
    expect((peer as any).provenance.intent(200).priorityMode).toBe('AUTO');
  });

  it('blocks peers through a failed acknowledged readback and retries only GET', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    page.docRecommendedTotal = 123456;
    const peer = openEditor(rows[1]);
    const mover = openEditor(rows[2]);
    const write = new Subject<number>();
    funding.bulkUpdateListGrants.and.returnValue(write);
    funding.getListDetail.and.returnValue(throwError(() => new Error('Read unavailable')));
    peer.formModel.docNotes = 'Peer notes';
    mover.onUserSelectChange('docPriority', '1');

    mover.onSave();
    peer.onSave();
    expect(peer.prioritySaveBlocked).toBeTrue();
    write.next(1);
    expect(mover.fundingRefreshError).toContain('Grant changes were saved');
    expect(page.docRecommendedTotal).toBe(123456);
    expect(peer.prioritySaveBlocked).toBeTrue();
    peer.onSave();
    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
    expect(currentOrder).toEqual([[2, 'desc']]);

    serverGrants = movedRows();
    funding.getListDetail.and.returnValue(of({ ...listDetail(), totalDocRecAmt: 246810 }));
    mover.refreshSavedFunding();
    flushMicrotasks();
    expect(page.docRecommendedTotal).toBe(246810);
    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
    expect(funding.getListDetail).toHaveBeenCalledTimes(2);
    expect(peer.formModel.docPriority).toBe('3');
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
  }));

  it('does not unblock peers when an authoritative readback omits an open grant', () => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    page.docRecommendedTotal = 145678;
    const peer = openEditor(rows[1]);
    const mover = openEditor(rows[2]);
    funding.getListDetail.and.returnValue(of({ grants: [grant(300, 1)], totalDocRecAmt: 987654 }));
    mover.onUserSelectChange('docPriority', '1');

    mover.onSave();

    expect(mover.fundingRefreshError).toContain('could not be refreshed');
    expect(page.docRecommendedTotal).toBe(145678);
    expect(peer.prioritySaveBlocked).toBeTrue();
    expect(peer.formModel.docPriority).toBe('2');
    serverGrants = movedRows();
    funding.getListDetail.and.returnValue(of(listDetail()));
    mover.refreshSavedFunding();
    expect(peer.formModel.docPriority).toBe('3');
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
  });

  it('does not unblock peers when the readback omits a displayed grant that is not open', () => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const peer = openEditor(rows[1]);
    const mover = openEditor(rows[2]);
    funding.getListDetail.and.returnValue(of({ grants: [grant(200, 3), grant(300, 1)] }));
    mover.onUserSelectChange('docPriority', '1');

    mover.onSave();

    expect(mover.fundingRefreshError).toContain('could not be refreshed');
    expect(peer.prioritySaveBlocked).toBeTrue();
    expect(peer.formModel.docPriority).toBe('2');
    serverGrants = movedRows();
    funding.getListDetail.and.returnValue(of(listDetail()));
    mover.refreshSavedFunding();
    expect(peer.formModel.docPriority).toBe('3');
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
  });

  it('retains an unknown outcome across collapse and requires support confirmation before GET', () => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const peer = openEditor(rows[1]);
    const mover = openEditor(rows[2]);
    funding.bulkUpdateListGrants.and.returnValue(throwError(() => ({ status: 500 })));
    mover.onUserSelectChange('docPriority', '1');

    mover.onSave();
    expect(mover.fundingRecoveryState).toBe('unknown');
    expect(peer.prioritySaveBlocked).toBeTrue();
    mover.forceDiscardAndClose();
    mover.onEdit();
    mover.recoverUnknownFunding();
    expect(funding.getListDetail).not.toHaveBeenCalled();

    serverGrants = movedRows();
    mover.unknownOutcomeConfirmed = true;
    mover.recoverUnknownFunding();
    expect(funding.getListDetail).toHaveBeenCalledTimes(1);
    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
    expect(peer.formModel.docPriority).toBe('3');
    expect(peer.prioritySaveBlocked).toBeFalse();
  });

  it('restores a pending write from storage before another open grant can save', () => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    TestBed.inject(FundingWriteRecoveryService).begin(42, 300);
    page.loadPendingFundingRecoveries();
    const peer = openEditor(rows[1]);
    const mover = openEditor(rows[2]);
    peer.formModel.docNotes = 'Peer notes';

    peer.onSave();
    expect(page.pendingFundingGrantLabels).toEqual(['GRANT-300']);
    expect(peer.prioritySaveBlocked).toBeTrue();
    expect(mover.fundingRecoveryState).toBe('unknown');
    expect(funding.bulkUpdateListGrants).not.toHaveBeenCalled();
    mover.unknownOutcomeConfirmed = true;
    mover.recoverUnknownFunding();
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(page.pendingFundingGrantLabels).toEqual([]);
  });

  it('keeps a pending-save warning loaded on entry visible and hides it only while a save blocks the page', () => {
    const testWindow = window as any;
    const originalJquery = testWindow.$;
    testWindow.$ = { fn: { DataTable: { ext: { pager: {} } } } };
    try {
      pageFixture.detectChanges();
    } finally {
      testWindow.$ = originalJquery;
    }
    seedRows([grant(100, 1), grant(300, 2)]);
    TestBed.inject(FundingWriteRecoveryService).begin(42, 300);
    page.loadPendingFundingRecoveries();
    const progress = TestBed.inject(FundingSaveProgressService);
    const warning = () => {
      pageFixture.detectChanges();
      return pageFixture.nativeElement.textContent.includes('Funding save pending for GRANT-300');
    };
    expect(progress.active).toBeFalse();
    expect(warning()).toBeTrue();
    const token = progress.begin();
    expect(warning()).toBeFalse();
    spyOnProperty(progress, 'showProgressMessages').and.returnValue(true);
    expect(warning()).toBeTrue();
    progress.end(token);
  });

  it('does not rebase another unresolved recovery until that write is confirmed and read back', () => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const recovery = TestBed.inject(FundingWriteRecoveryService);
    recovery.begin(42, 300);
    recovery.mark(42, 300, 'saved');
    recovery.begin(42, 200);
    page.loadPendingFundingRecoveries();
    const peer = openEditor(rows[1]);
    const mover = openEditor(rows[2]);
    serverGrants = movedRows();

    mover.refreshSavedFunding();
    expect(peer.formModel.docPriority).toBe('2');
    expect(peer.fundingRecoveryState).toBe('unknown');
    expect(mover.prioritySaveBlocked).toBeTrue();
    peer.recoverUnknownFunding();
    expect(funding.getListDetail).toHaveBeenCalledTimes(1);

    peer.unknownOutcomeConfirmed = true;
    peer.recoverUnknownFunding();
    expect(peer.formModel.docPriority).toBe('3');
    expect(mover.prioritySaveBlocked).toBeFalse();
    expect(funding.getListDetail).toHaveBeenCalledTimes(2);
  });

  it('blocks saves when the page cannot inspect recovery records and permits a retry', () => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    const recovery = TestBed.inject(FundingWriteRecoveryService);
    const inspect = spyOn(recovery, 'pendingApplIds').and.throwError('Storage unavailable');
    page.loadPendingFundingRecoveries();
    const peer = openEditor(rows[1]);
    peer.formModel.docNotes = 'Peer notes';

    peer.onSave();
    expect(page.fundingRecoveryError).toContain('Contact support');
    expect(peer.prioritySaveBlocked).toBeTrue();
    expect(funding.bulkUpdateListGrants).not.toHaveBeenCalled();
    inspect.and.returnValue([]);
    page.loadPendingFundingRecoveries();
    expect(page.fundingRecoveryError).toBe('');
    expect(peer.prioritySaveBlocked).toBeFalse();
  });

  it('fails closed for peers if recovery storage becomes unavailable while preparing a save', () => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    const peer = openEditor(rows[0]);
    const mover = openEditor(rows[1]);
    const recovery = TestBed.inject(FundingWriteRecoveryService);
    const begin = spyOn(recovery, 'begin').and.throwError('Storage unavailable');
    mover.onUserSelectChange('docPriority', '1');

    mover.onSave();
    expect(page.fundingRecoveryError).toContain('Contact support');
    expect(peer.prioritySaveBlocked).toBeTrue();
    expect(funding.bulkUpdateListGrants).not.toHaveBeenCalled();

    begin.and.callThrough();
    page.loadPendingFundingRecoveries();
    expect(peer.prioritySaveBlocked).toBeFalse();
  });

  it('releases the same-page gate after a definite rejected write', () => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    const peer = openEditor(rows[0]);
    const mover = openEditor(rows[1]);
    funding.bulkUpdateListGrants.and.returnValue(throwError(() => ({ status: 400 })));
    mover.onUserSelectChange('docPriority', '1');

    mover.onSave();

    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(mover.fundingRecoveryState).toBeNull();
    expect(funding.getListDetail).not.toHaveBeenCalled();
  });

  it('keeps the selected sort for a notes-only save and a no-op', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    const notes = openEditor(rows[0]);
    const unchanged = openEditor(rows[1]);
    notes.formModel.docNotes = 'Updated notes';
    serverGrants[0].docNotes = 'Updated notes';

    notes.onSave();
    unchanged.onSave();
    flushMicrotasks();

    expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
    expect(order).not.toHaveBeenCalled();
    expect(currentOrder).toEqual([[2, 'desc']]);
  }));

  it('re-sorts and refreshes the Overview after an OEFIA Pay-to-Do Not Pay save', fakeAsync(() => {
    (TestBed.inject(AppUserSessionService).hasRole as jasmine.Spy)
      .and.callFake(role => role === roleNames.OEFIA_CERTIFIER);
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    page.docRecommendedTotal = 156789;
    const detail = openEditor(rows[1]);
    const response = new Subject<FundingSubmissionListDetailDto>();
    funding.getListDetail.and.returnValue(response);
    serverGrants[1] = grant(200, null, {
      docDecision: 'Do Not Pay', docNotes: 'Stored note', docRecommendedAmount: null,
      docRecommendedReductionPct: null
    });
    detail.onUserSelectChange('docDecision', 'Do Not Pay');

    detail.onSave();
    expect(page.docRecommendedTotal).toBe(156789);
    response.next({ ...listDetail(), totalDocRecAmt: 42123 });
    flushMicrotasks();

    expect(funding.bulkUpdateListGrants.calls.mostRecent().args[0].fields.docPriority).toBeNull();
    expect(funding.bulkUpdateListGrants.calls.mostRecent().args[0].fields.docRecAmt).toBeNull();
    expect(page.docRecommendedTotal).toBe(42123);
    expect(order).toHaveBeenCalledTimes(1);
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);

    const testWindow = window as any;
    const originalJquery = testWindow.$;
    testWindow.$ = { fn: { DataTable: { ext: { pager: {} } } } };
    try {
      pageFixture.detectChanges();
      expect(pageFixture.nativeElement.textContent.replace(/\s+/g, ' '))
        .toContain('DOC Recommended Total: $42,123');
    } finally {
      testWindow.$ = originalJquery;
    }
    tick();
  }));

  it('re-sorts and refreshes the DOC-scoped Overview after a Do Not Pay-to-Pay save', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, null, {
      docDecision: 'Do Not Pay', docRecommendedAmount: null, docRecommendedReductionPct: null
    })];
    seedRows(rows);
    page.docRecommendedTotal = 38221;
    const defaults: FundingSubmissionDocPayDefaultsDto = {
      applId: 200, transitionEligible: true, budgetCategories: 'R01', docNciSelection: 'DOC',
      annualOrMyf: 'MYF', docPriority: '2', docRecAmt: 90000, docRecReductionPct: 10
    };
    funding.getDocPayDefaults.and.returnValue(of([defaults]));
    const detail = openEditor(rows[1]);
    serverGrants[1] = grant(200, 2, {
      budgetCategoryCode: 'R01', docNciSelection: 'DOC', annualOrMyf: 'MYF',
      docRecommendedAmount: 73000, docRecommendedReductionPct: 27
    });
    funding.getListDetail.and.returnValue(of({ ...listDetail(), totalDocRecAmt: 247321 }));

    detail.onUserSelectChange('docDecision', 'Pay');
    expect(page.docRecommendedTotal).toBe(38221);
    detail.onSave();
    flushMicrotasks();

    expect(funding.bulkUpdateListGrants.calls.mostRecent().args[0].transitionIntents[0].priorityMode).toBe('AUTO');
    expect(detail.data.docRecommendedAmount).toBe(73000);
    expect(page.docRecommendedTotal).toBe(247321);
    expect(order).toHaveBeenCalledTimes(1);
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
  }));

  it('re-sorts when only a peer in the saved DOC changed priority and preserves another DOC', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 3), grant(300, 7, { doc: 'DCP' })];
    seedRows(rows);
    const detail = openEditor(rows[0]);
    const peer = openEditor(rows[1]);
    serverGrants[0].docNotes = 'Updated notes';
    serverGrants[1].docPriority = 2;
    detail.formModel.docNotes = 'Updated notes';
    detail.onSave();
    flushMicrotasks();
    expect(peer.formModel.docPriority).toBe('2');
    expect(rows[2].docPriority).toBe(7);
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
  }));

  for (const emptyDoc of [false, true]) {
    it(`uses API-provided restoration options and append preview with empty DOC=${emptyDoc}`, () => {
      const rows = emptyDoc
        ? [grant(200, 99, { docDecision: 'Do Not Pay' })]
        : [grant(100, 3), grant(200, 99, { docDecision: 'Do Not Pay' }),
          grant(300, 99, { docDecision: 'Do Not Pay' })];
      seedRows(rows);
      const append = emptyDoc ? 1 : 2;
      funding.getDocPriorityOptions.and.returnValue(of(emptyDoc ? [1] : [1, 2]));
      funding.getDocPayDefaults.and.returnValue(of([{
        applId: 200, transitionEligible: true, budgetCategories: 'R01', docNciSelection: 'DOC',
        annualOrMyf: 'MYF', docPriority: String(append), docRecAmt: 90000, docRecReductionPct: 10
      }]));
      const detail = openEditor(rows.find(row => row.applId === 200));
      expect(detail.formModel.docPriority).toBeNull();
      detail.onUserSelectChange('docDecision', 'Pay');
      expect(detail.docPriorityOptions.map(option => option.id)).toEqual(emptyDoc ? ['1'] : ['1', '2']);
      expect(detail.formModel.docPriority).toBe(String(append));
      expect(detail.docPriorityOptionsError).toBeNull();
    });
  }

  for (const reason of [
    { status: 409, code: 'DOC_PRIORITY_SEQUENCE_AMBIGUOUS', message: 'The DOC priorities are ambiguous.' },
    { status: 400, code: 'DOC_PRIORITY_INVALID', message: 'The DOC priority is invalid.' },
    { status: 400, code: 'DOC_PRIORITY_OUT_OF_RANGE', message: 'The DOC priority is out of range.' }
  ]) {
    it(`retains the safe ${reason.code} reason, including through conflict readback retry`, () => {
      const rows = [grant(100, 1), grant(200, 2)];
      seedRows(rows);
      const detail = openEditor(rows[0]);
      funding.bulkUpdateListGrants.and.returnValue(throwError(() => ({
        status: reason.status, error: {
          errorMessage: reason.message,
          additionalData: { reasonCode: reason.code, correlationId: 'test-correlation' }
        }
      })));
      funding.getListDetail.and.returnValue(throwError(() => ({ status: 500 })));
      detail.onUserSelectChange('docPriority', '2');
      detail.onSave();
      expect(detail.fundingSaveError).toBe(reason.message);
      if (reason.status === 409) {
        expect(detail.fundingRefreshError).toContain('could not be refreshed');
        funding.getListDetail.and.returnValue(of(listDetail()));
        detail.refreshSavedFunding();
        expect(detail.fundingSaveError).toBe(reason.message);
        expect(detail.fundingRefreshError).toBeNull();
      }
      expect(funding.bulkUpdateListGrants).toHaveBeenCalledTimes(1);
      expect(detail.formModel.docPriority).toBe('2');
    });
  }

  it('uses the generic refresh banner when a conflict has no safe reason', () => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    page.docRecommendedTotal = 55555;
    const detail = openEditor(rows[0]);
    funding.bulkUpdateListGrants.and.returnValue(throwError(() => ({ status: 409 })));
    funding.getListDetail.and.returnValue(of({ ...listDetail(), totalDocRecAmt: null }));
    detail.onUserSelectChange('docPriority', '2');
    detail.onSave();
    expect(detail.fundingSaveError).toBe('Server values were refreshed. Review your unsaved changes before saving.');
    expect(page.docRecommendedTotal).toBe(0);
  });

  it('retains a supplied rejection message even without a reason code', () => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    const detail = openEditor(rows[0]);
    funding.bulkUpdateListGrants.and.returnValue(throwError(() => ({
      status: 409, error: { message: 'The submitted DOC priority is no longer available.' }
    })));
    detail.onUserSelectChange('docPriority', '2');
    detail.onSave();
    expect(detail.fundingSaveError).toBe('The submitted DOC priority is no longer available.');
  });

  it('preserves the selected sort when only another DOC changed priority', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 3, { doc: 'DCP' })];
    seedRows(rows);
    const detail = openEditor(rows[0]);
    detail.formModel.docNotes = 'Updated notes';
    serverGrants[0].docNotes = 'Updated notes';
    serverGrants[1].docPriority = 2;
    detail.onSave();
    flushMicrotasks();
    expect(order).not.toHaveBeenCalled();
    expect(currentOrder).toEqual([[2, 'desc']]);
  }));

  it('re-sorts after an actual removal, rebases a surviving edit, and refreshes priority options', fakeAsync(() => {
    const rows = [1, 2, 3, 4, 5].map(priority => grant(priority * 100, priority));
    seedRows(rows);
    const peer = openEditor(rows[2]);
    page.selectedRows.set(200, rows[1]);
    funding.removeGrantsFromList.and.returnValue(of({ grantsRemoved: 1, removedGrantNumbers: ['GRANT-200'] }));
    serverGrants = [grant(100, 1), grant(300, 2), grant(400, 3), grant(500, 4)];
    funding.getDocPriorityOptions.and.returnValue(of([1, 2, 3, 4]));
    const readback = new Subject<FundingSubmissionListDetailDto>();
    funding.getListDetail.and.returnValue(readback);

    page.onConfirmRemove();
    peer.formModel.docNotes = 'New notes while removing';
    readback.next(listDetail());
    readback.complete();
    flushMicrotasks();

    expect(peer.formModel.docPriority).toBe('2');
    expect(peer.formModel.docNotes).toBe('New notes while removing');
    expect(JSON.parse((peer as any).initialFundingSnapshot).docPriority).toBe('2');
    expect(peer.hasUnsavedChanges()).toBeTrue();
    expect(peer.docPriorityOptions.map(option => option.id)).toEqual(['1', '2', '3', '4']);
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
  }));

  it('keeps an in-flight AUTO preview usable when removal refreshes its grant', () => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, null, { docDecision: 'Do Not Pay' })];
    seedRows(rows);
    const peer = openEditor(rows[2]);
    const originalData = peer.data;
    const oldDefaults = new Subject<FundingSubmissionDocPayDefaultsDto[]>();
    const newDefaults = new Subject<FundingSubmissionDocPayDefaultsDto[]>();
    funding.getDocPayDefaults.and.returnValues(oldDefaults, newDefaults);
    peer.onUserSelectChange('docDecision', 'Pay');
    page.selectedRows.set(200, rows[1]);
    funding.removeGrantsFromList.and.returnValue(of({ grantsRemoved: 1 }));
    serverGrants = [grant(100, 1), grant(300, null, { docDecision: 'Do Not Pay' })];

    page.onConfirmRemove();
    expect(peer.data).toBe(originalData);
    expect(funding.getDocPayDefaults).toHaveBeenCalledTimes(2);
    newDefaults.next([{
      applId: 300, transitionEligible: true, budgetCategories: 'R01', docNciSelection: 'DOC',
      annualOrMyf: 'MYF', docPriority: '2', docRecAmt: 90000, docRecReductionPct: 10
    }]);

    expect(peer.formModel.docPriority).toBe('2');
    expect(peer.docPayDefaultsLoading).toBeFalse();
    expect((peer as any).provenance.intent(300).priorityMode).toBe('AUTO');
  });

  it('keeps an expanded editor attached and usable after a real DataTables removal reload', fakeAsync(() => {
    const jquery = require('jquery');
    const pluginNames = ['dataTable', 'DataTable', 'dataTableSettings', 'dataTableExt'];
    const originalPlugins = pluginNames.map(name => Object.getOwnPropertyDescriptor(jquery.fn, name));
    const originalDollar = (window as any).$;
    const originalHandlers = new Set(
      (jquery._data(document, 'events')?.['plugin-init'] ?? []).map(entry => entry.handler)
    );
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>ID</th><th>DOC</th><th>Grant</th><th>Priority</th></tr></thead><tbody></tbody>';
    document.body.appendChild(table);
    let dt: DataTables.Api;
    try {
      installDataTables(jquery);
      (window as any).$ = jquery;
      const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
      seedRows(rows);
      dt = jquery(table).DataTable({
        ajax: (params, callback) => page.ajaxCall(page, params, callback),
        columns: page.dtOptions.columns,
        paging: false,
        searching: false,
        order: [[2, 'desc']]
      });
      page.dtElement = { dtInstance: Promise.resolve(dt) } as any;
      const peer = openEditor(rows[2]);
      const host: HTMLElement = (page as any).detailComponentsByApplId.get(300).location.nativeElement;
      const rowForPeer = () => dt.row((_index: number, data: FundingSubmissionListGrantDto) => data.applId === 300);
      rowForPeer().child(host).show();
      peer.saved.subscribe(() => (page as any).handleDetailSaved(rowForPeer()));
      peer.formModel.docNotes = 'Unsaved notes';
      peer.onNotesModelChange('docNotes');
      expect(document.body.contains(host)).toBeTrue();

      page.selectedRows.set(200, rows[1]);
      funding.removeGrantsFromList.and.returnValue(of({ grantsRemoved: 1 }));
      serverGrants = [grant(100, 1), grant(300, 2)];
      page.onConfirmRemove();
      flushMicrotasks();

      expect(document.body.contains(host)).toBeTrue();
      expect(rowForPeer().child.isShown()).toBeTruthy();
      expect(peer.formModel.docPriority).toBe('2');
      expect(peer.formModel.docNotes).toBe('Unsaved notes');
      serverGrants[1].docNotes = 'Unsaved notes';
      peer.onSave();
      flushMicrotasks();
      expect(funding.bulkUpdateListGrants.calls.mostRecent().args[0].fields.docPriority).toBe('2');
      expect(document.body.contains(host)).toBeTrue();
    } finally {
      dt?.destroy();
      tick(500);
      table.remove();
      const handlers = jquery._data(document, 'events')?.['plugin-init'] ?? [];
      handlers.filter(entry => !originalHandlers.has(entry.handler))
        .forEach(entry => jquery(document).off('plugin-init.dt', entry.handler));
      pluginNames.forEach((name, index) => {
        if (originalPlugins[index]) {
          Object.defineProperty(jquery.fn, name, originalPlugins[index]);
        } else {
          delete jquery.fn[name];
        }
      });
      (window as any).$ = originalDollar;
    }
  }));

  it('keeps the selected sort for a blocked-only removal', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    page.selectedRows.set(200, rows[1]);
    funding.removeGrantsFromList.and.returnValue(of({ grantsRemoved: 0, blockedGrantNumbers: ['GRANT-200'] }));

    page.onConfirmRemove();
    flushMicrotasks();
    tick();

    expect(page.blockedGrantNumbers).toEqual(['GRANT-200']);
    expect(order).not.toHaveBeenCalled();
    expect(currentOrder).toEqual([[2, 'desc']]);
  }));

  it('keeps peers blocked after a removal readback failure and retries GET without removing twice', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const peer = openEditor(rows[2]);
    page.selectedRows.set(200, rows[1]);
    funding.removeGrantsFromList.and.returnValue(of({ grantsRemoved: 1 }));
    funding.getListDetail.and.returnValue(throwError(() => new Error('Read unavailable')));

    page.onConfirmRemove();
    expect(page.removalRefreshError).toContain('could not be reconciled');
    expect(peer.prioritySaveBlocked).toBeTrue();
    expect(order).not.toHaveBeenCalled();

    serverGrants = [grant(100, 1), grant(300, 2)];
    funding.getListDetail.and.returnValue(of(listDetail()));
    page.retryRemovalRefresh();
    flushMicrotasks();
    expect(funding.removeGrantsFromList).toHaveBeenCalledTimes(1);
    expect(funding.getListDetail).toHaveBeenCalledTimes(2);
    expect(peer.formModel.docPriority).toBe('2');
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
  }));

  it('keeps the removal gate closed if readback still contains a reported removed grant', () => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const peer = openEditor(rows[2]);
    page.selectedRows.set(200, rows[1]);
    funding.removeGrantsFromList.and.returnValue(of({ grantsRemoved: 1 }));

    page.onConfirmRemove();

    expect(page.removalRefreshError).toContain('could not be reconciled');
    expect(peer.prioritySaveBlocked).toBeTrue();
    expect(peer.formModel.docPriority).toBe('3');
    serverGrants = [grant(100, 1), grant(300, 2)];
    page.retryRemovalRefresh();
    expect(peer.formModel.docPriority).toBe('2');
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(funding.removeGrantsFromList).toHaveBeenCalledTimes(1);
  });

  it('retains a blocked selected grant and rebases it when another selected grant is removed', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const blocked = openEditor(rows[2]);
    page.selectedRows.set(200, rows[1]);
    page.selectedRows.set(300, rows[2]);
    funding.removeGrantsFromList.and.returnValue(of({
      grantsRemoved: 1, removedGrantNumbers: ['GRANT-200'], blockedGrantNumbers: ['GRANT-300']
    }));
    serverGrants = [grant(100, 1), grant(300, 2)];

    page.onConfirmRemove();
    flushMicrotasks();
    tick();

    expect(page.blockedGrantNumbers).toEqual(['GRANT-300']);
    expect(blocked.formModel.docPriority).toBe('2');
    expect(blocked.hasUnsavedChanges()).toBeFalse();
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
  }));

  it('rejects a removal readback that omits a reported blocked grant', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const blocked = openEditor(rows[2]);
    page.selectedRows.set(200, rows[1]);
    page.selectedRows.set(300, rows[2]);
    funding.removeGrantsFromList.and.returnValue(of({
      grantsRemoved: 1, removedGrantNumbers: ['GRANT-200'], blockedGrantNumbers: ['GRANT-300']
    }));
    serverGrants = [grant(100, 1)];

    page.onConfirmRemove();
    tick();

    expect(page.removalRefreshError).toContain('could not be reconciled');
    expect(blocked.isEditMode).toBeTrue();
    expect(blocked.formModel.docPriority).toBe('3');
    expect(blocked.prioritySaveBlocked).toBeTrue();
  }));

  it('also retains the removal gate when status history fails and retries the readback', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
    seedRows(rows);
    const peer = openEditor(rows[2]);
    page.selectedRows.set(200, rows[1]);
    funding.removeGrantsFromList.and.returnValue(of({ grantsRemoved: 1 }));
    funding.getListStatusHistory.and.returnValue(throwError(() => new Error('History unavailable')));
    serverGrants = [grant(100, 1), grant(300, 2)];

    page.onConfirmRemove();
    expect(page.removalRefreshError).toContain('could not be reconciled');
    expect(peer.prioritySaveBlocked).toBeTrue();
    funding.getListStatusHistory.and.returnValue(of([]));
    page.retryRemovalRefresh();
    flushMicrotasks();
    expect(funding.removeGrantsFromList).toHaveBeenCalledTimes(1);
    expect(peer.formModel.docPriority).toBe('2');
    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
  }));

  for (const response of ['error', 'empty', 'malformed']) {
    it(`requires support confirmation before reconciling an ${response} removal outcome`, fakeAsync(() => {
      const rows = [grant(100, 1), grant(200, 2), grant(300, 3)];
      seedRows(rows);
      const peer = openEditor(rows[2]);
      page.selectedRows.set(200, rows[1]);
      funding.removeGrantsFromList.and.returnValue(response === 'error'
        ? throwError(() => ({ status: 500 })) : response === 'empty' ? EMPTY : of({}));

      page.onConfirmRemove();
      page.retryRemovalRefresh();
      page.recoverUnknownRemoval();
      expect(page.removalOutcomeUnknown).toBeTrue();
      expect(peer.prioritySaveBlocked).toBeTrue();
      expect(funding.getListDetail).not.toHaveBeenCalled();

      serverGrants = [grant(100, 1), grant(300, 2)];
      page.unknownRemovalConfirmed = true;
      page.recoverUnknownRemoval();
      flushMicrotasks();
      expect(funding.removeGrantsFromList).toHaveBeenCalledTimes(1);
      expect(funding.getListDetail).toHaveBeenCalledTimes(1);
      expect(peer.formModel.docPriority).toBe('2');
      expect(peer.prioritySaveBlocked).toBeFalse();
      expect(currentOrder).toEqual([[1, 'asc'], [3, 'asc']]);
    }));
  }

  it('preserves sorting if a confirmed unknown removal did not actually remove a grant', fakeAsync(() => {
    const rows = [grant(100, 1), grant(200, 2)];
    seedRows(rows);
    const peer = openEditor(rows[0]);
    page.selectedRows.set(200, rows[1]);
    funding.removeGrantsFromList.and.returnValue(throwError(() => ({ status: 0 })));
    page.onConfirmRemove();
    page.unknownRemovalConfirmed = true;

    page.recoverUnknownRemoval();
    flushMicrotasks();

    expect(peer.prioritySaveBlocked).toBeFalse();
    expect(order).not.toHaveBeenCalled();
    expect(currentOrder).toEqual([[2, 'desc']]);
  }));
});
