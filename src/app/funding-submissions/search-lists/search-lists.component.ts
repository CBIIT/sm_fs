import { AfterViewInit, ChangeDetectorRef, Component, ElementRef, EnvironmentInjector, HostListener, OnDestroy, OnInit, TemplateRef, ViewChild, createComponent } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';
import { Observable, Subject, Subscription, defaultIfEmpty, forkJoin, map, take } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { DataTableDirective } from 'angular-datatables';
import { GrantDetailComponent } from './grant-detail/grant-detail.component';
import { Select2OptionData } from 'ng-select2';
import { FundingSubmissionsService, FundingSubmissionListDetailDto, FundingSubmissionListGrantDto, FundingSubmissionListGrantExportRequestDto, FundingSubmissionSendToNciDirectorRequestDto } from '@cbiit/i2efsws-lib';
import { AppPropertiesService, LoaderService } from '@cbiit/i2ecui-lib';
import { DatatableThrottle } from '../../utils/datatable-throttle';
import { roleNames } from '../../service/role-names';
import { FoaCellRendererComponent } from '../../table-cell-renderers/foa-cell-renderer/foa-cell-renderer.component';
import { FullGrantNumberCellRendererComponent } from '../../table-cell-renderers/full-grant-number-renderer/full-grant-number-cell-renderer.component';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FundingSubmDropdownLookupService } from '../funding-subm-dropdown-lookup.service';
import { AppUserSessionService } from 'src/app/service/app-user-session.service';
import { NciDecisionCellRendererComponent } from '../../table-cell-renderers/nci-decision-cell-renderer/nci-decision-cell-renderer.component';
import { formatFundingSubmissionDate, formatNciDecision } from '../../utils/funding-submission-format';
import { FundingRequestErrorScopeService } from '../funding-request-error-scope.service';
import { FundingSaveProgressService } from '../funding-save-progress.service';
import { FundingWriteRecoveryService, isDefiniteFundingWriteRejection } from '../funding-write-recovery.service';
import { DetailPriorityCoordinator } from './detail-priority-coordinator';
import { unexpectedErrorMessage } from '../doc-pay-defaults';

declare var $: any;

type NciTabId = 'all' | 'pending' | 'approved' | 'hold' | 'rejected' | 'recusals';

interface RemovalReadback {
  listId: number;
  requestedApplIds: Set<number>;
  blockedApplIds: Set<number>;
  previousApplIds: Set<number>;
  grantsRemoved: number | null;
}

@Component({
  selector: 'app-search-lists',
  templateUrl: './search-lists.component.html',
  styleUrls: ['./search-lists.component.css']
})
export class SearchListsComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild(DataTableDirective, { static: false }) dtElement: DataTableDirective;
  @ViewChild('fullGrantNumberRenderer') fullGrantNumberRenderer: TemplateRef<FullGrantNumberCellRendererComponent>;
  @ViewChild('foaCellRender') foaCellRender: TemplateRef<FoaCellRendererComponent>;
  @ViewChild('nciDecisionRenderer') nciDecisionRenderer: TemplateRef<NciDecisionCellRendererComponent>;
  @ViewChild('removeGrantsWarningModal') private removeGrantsWarningModalRef: TemplateRef<any>;
  @ViewChild('sendGrantsInDraftWarningModal') private sendGrantsInDraftWarningModalRef: TemplateRef<any>;
  @ViewChild('sendGrantsToOefiaModal') private sendGrantsToOefiaModalTemplate: TemplateRef<any>;
  @ViewChild('sendGrantsByDocWarningModal') private sendGrantsByDocWarningModalRef: TemplateRef<any>;
  @ViewChild('unsavedChangesWarningModal') private unsavedChangesWarningModalRef: TemplateRef<any>;
  @ViewChild('justificationWarningAlert') private justificationWarningAlertRef: ElementRef<HTMLElement>;
  @ViewChild('blockedGrantWarningAlert') private blockedGrantWarningAlertRef: ElementRef<HTMLElement>;

  private removeModalRef: NgbModalRef;
  private sendGrantsInDraftModalRef: NgbModalRef;
  private sendGrantsToOefiaModalRef: NgbModalRef;
  private sendGrantsByDocModalRef: NgbModalRef;
  private unsavedWarningModalRef: NgbModalRef;
  private pendingGuardedAction: (() => void) | null = null;
  private pendingGuardCancelAction: (() => void) | null = null;
  private pendingRouteLeaveDecision: ((allow: boolean) => void) | null = null;
  readonly unsavedChangesWarningMessage = 'Are you sure you want to navigate away from funding submissions edits? All unsaved changes will be lost.';
  private detailComponentsByApplId = new Map<number, any>();
  private tableGuardContainerEl: HTMLElement | null = null;
  private tableGuardCaptureHandler: ((event: Event) => void) | null = null;
  private globalAnchorGuardCaptureHandler: ((event: MouseEvent) => void) | null = null;
  private pendingRealignFrame: number | null = null;
  private dragScrollContainerEl: HTMLElement | null = null;
  private dragScrollBodyEl: HTMLElement | null = null;
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartScrollLeft = 0;
  private readonly tablePageIntentSelector = '.dataTables_paginate .paginate_button, .dataTables_paginate .page-item, .dataTables_paginate a.page-link, .dt-paging-button';
  private readonly tableSortIntentSelector = 'thead th.sorting, thead th.sorting_asc, thead th.sorting_desc';
  private readonly dragScrollIgnoreSelector = 'a, button, input, select, textarea, label, thead, th, .dataTables_paginate, .dataTables_paginate *, .dt-paging-button, .select-checkbox, .toggle-details, .select2, .select2-container, .select2-selection, .select2-selection__rendered, .select2-selection__arrow';

  i2eURL = '';
  grantViewerUrl = '';
  eGrantsUrl = '';
  documentURL = '';

  selectionDate = '';
  // List whose detail-provided name has been accepted; later route hints must not replace it.
  private acceptedSelectionDateListId: number | null = null;
  listId = 0;
  fromRoute = '';
  backLabel = 'Back to Search Results';
  backRoute = '/funding-submissions/create';
  totalGrants = 0;
  docRecommendedTotal = 0;
  saveSuccessMessage = '';
  originalAmendmentConflictMessages: string[] = [];
  advancedDocStageRejectionMessages: string[] = [];

  docStatusColumns: any[][] = [];
  isCurrentStatusDraft = false;
  listStatus = ''
  listHistory: any[] = [];
  dtOptions: any = {};
  dtTrigger: Subject<any> = new Subject<any>();
  throttle: DatatableThrottle = new DatatableThrottle();

  selectedViewDoc: string = null;
  selectedRows = new Map<number, any>();
  private pendingSelectedApplIds: number[] = [];
  filteredDoc: string | null = null;
  sendGrantsToDocsSuccessMessage = '';
  sendGrantsToDocsErrorMessage = '';
  sendGrantsToOefiaSuccess = false;
  sendGrantsToOefiaErrorMessage = '';
  removeGrantsErrorMessage = '';
  bulkEditErrorMessage = '';
  removalRefreshError = '';
  removalOutcomeUnknown = false;
  unknownRemovalConfirmed = false;
  fundingRecoveryError = '';
  justificationWarningMessage = '';
  isSendGrantsInDraftInProgress = false;
  isSendGrantsToOefiaInProgress = false;
  sendGrantsModalTitle = 'Send Grants to DOCs';
  sendGrantsModalDescription = 'Clicking yes will send all grants currently in Draft status to the appropriate Division Offices and Centers (DOCs) for Review.';
  sendGrantsModalQuestion = 'Are you sure you want to Continue?';
  private sendGrantsFlow: 'docs' | 'byDoc' = 'docs';
  sendByDocDocs: Array<{ doc: string; count: number; selected: boolean; docNonIds: number[] }> = [];
  currentReviewStatus = 'Draft';
  docFundingListCor = false;
  isNciDirector = false;
  isOEFIACerifier = false;
  isFinancialAnalyst = false;
  readonly nciTabs: { id: NciTabId; label: string }[] = [
    { id: 'all', label: 'All Grants' },
    { id: 'pending', label: 'Pending Review' },
    { id: 'approved', label: 'Approved' },
    { id: 'hold', label: 'On Hold' },
    { id: 'rejected', label: 'Rejected' },
    { id: 'recusals', label: 'Recusals' }
  ];
  selectedNciTab: NciTabId = 'all';
  blockedGrantNumbers: string[] = [];
  private cachedGrants: FundingSubmissionListGrantDto[] = [];
  private actualDocStatusCodes = new Map<number, string>();
  private listMetaSubscription: Subscription;
  private removalWriteSubscription: Subscription;
  private listMetaVersion = 0;
  private priorityRenderVersion = 0;
  private destroyed = false;
  private pendingPriorityOrder: Array<Array<string | number>> | null = null;
  private deferredListMetaRefresh = false;
  private removalReadback: RemovalReadback | null = null;
  private readonly priorityCoordinator = new DetailPriorityCoordinator(
    (listId, applId, detail, moved) => this.reconcileDetailPriorities(listId, applId, detail, moved),
    listId => this.onPriorityCoordinatorChange(listId)
  );
  viewDocOptions: Select2OptionData[] = [
    { id: 'AB', text: 'Abstract(s)' },
    { id: 'SS', text: 'Summary Statement(s)' },
    { id: 'both', text: 'Abstract(s) and Summary Statement(s)' },
    { id: 'JST', text: 'Justification(s)' }
  ];

  // Display CODE vs NAME Reconciliation (2026-08-25): docDecision CODE → NAME lookup map,
  // built once from FundingSubmDropdownLookupService's cached options (shared with Individual
  // Edit / Bulk Edit, not a second/duplicate lookup-fetching mechanism). Populated in
  // ngOnInit(); see resolveDocDecisionDisplay(). Future-proofing only — docDecision's mock data
  // currently defines CODE and NAME as the same literal string, so this map has no live-visible
  // effect today, but protects the grid if a real lookup table is ever introduced.
  private docDecisionDisplayMap = new Map<string, string>();

  private readonly onHorizontalDragPointerDown = (event: PointerEvent): void => {
    if (!this.dragScrollBodyEl || !this.dragScrollContainerEl) return;
    if (event.pointerType !== 'mouse' || event.button !== 0) return;

    const target = event.target as HTMLElement | null;
    if (!target
      || target === this.dragScrollBodyEl
      || !this.dragScrollBodyEl.contains(target)
      || target.closest('.detail-row-sticky')
      || target.closest(this.dragScrollIgnoreSelector)) {
      return;
    }

    this.dragPointerId = event.pointerId;
    this.dragStartX = event.clientX;
    this.dragStartScrollLeft = this.dragScrollBodyEl.scrollLeft;
    this.dragScrollBodyEl.classList.add('dragging');
    this.dragScrollContainerEl.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  private readonly onHorizontalDragPointerMove = (event: PointerEvent): void => {
    if (!this.dragScrollBodyEl) return;
    if (this.dragPointerId !== event.pointerId) return;

    const deltaX = event.clientX - this.dragStartX;
    this.dragScrollBodyEl.scrollLeft = this.dragStartScrollLeft - deltaX;
    event.preventDefault();
  };

  private readonly onHorizontalDragPointerEnd = (event: PointerEvent): void => {
    if (!this.dragScrollBodyEl || !this.dragScrollContainerEl) return;
    if (this.dragPointerId !== event.pointerId) return;

    this.dragScrollBodyEl.classList.remove('dragging');
    if (this.dragScrollContainerEl.hasPointerCapture(event.pointerId)) {
      this.dragScrollContainerEl.releasePointerCapture(event.pointerId);
    }
    this.dragPointerId = null;
  };

  constructor(
    private loaderService: LoaderService,
    private route: ActivatedRoute,
    private router: Router,
     private userSessionService: AppUserSessionService,
    private logger: NGXLogger,
    private environmentInjector: EnvironmentInjector,
    private propertiesService: AppPropertiesService,
    private cdr: ChangeDetectorRef,
    private fundingSubmissionsService: FundingSubmissionsService,
    private http: HttpClient,
    private modalService: NgbModal,
    private dropdownLookupService: FundingSubmDropdownLookupService,
    private fundingErrorScope: FundingRequestErrorScopeService,
    private fundingWriteRecovery: FundingWriteRecoveryService,
    readonly saveProgress: FundingSaveProgressService
  ) { }

  ngOnInit(): void {
    let navigationState = history.state;
    if (navigationState?.selectionListId !== undefined || navigationState?.selectedApplIds !== undefined) {
      const remainingState = { ...navigationState };
      delete remainingState.selectionListId;
      delete remainingState.selectedApplIds;
      history.replaceState(remainingState, document.title);
    }
    this.bindGlobalNavigationUnsavedGuard();
    this.docFundingListCor = this.userSessionService.hasRole(roleNames.DOC_FUNDING_LIST_COR);
    this.isOEFIACerifier = this.userSessionService.hasRole(roleNames.OEFIA_CERTIFIER);
    this.isNciDirector = this.userSessionService.hasRole(roleNames.NCI_DIRECTOR);
    this.isFinancialAnalyst = this.userSessionService.hasRole(roleNames.FINANCIAL_ANALYST);
    this.dropdownLookupService.getDocDecisions().subscribe({
      next: options => {
        this.docDecisionDisplayMap = new Map(options.map(option => [String(option.id), option.text]));
        if (this.dtElement?.dtInstance) {
          this.dtElement.dtInstance.then(dtInstance => dtInstance.rows().invalidate().draw(false));
        }
      },
      error: err => this.logger.error('Failed to load DOC Decision options', err)
    });
    this.route.queryParams.subscribe(params => {
      if (params['listId']) {
        const previousListId = this.listId;
        this.listId = Number(params['listId']);
        if (previousListId !== this.listId) {
          this.acceptedSelectionDateListId = null;
        }
        this.applySelectionDateHint(params['selectionDate']);
        this.pendingSelectedApplIds = navigationState?.selectionListId === this.listId
          ? navigationState.selectedApplIds || []
          : [];
        navigationState = null;
        this.loadPendingFundingRecoveries();
        this.loadListMeta(false, previousListId !== this.listId);
      } else {
        this.applySelectionDateHint(params['selectionDate']);
      }
      this.fromRoute = params['from'] || '';
      if (params['from'] === 'lists') {
        this.backLabel = 'Back to Search List View';
        this.backRoute = '/funding-submissions/lists';
      } else {
        this.backLabel = 'Back to Search Results';
        this.backRoute = '/funding-submissions/create';
      }
    });
    $.fn.DataTable.ext.pager.numbers_length = 5;
    this.grantViewerUrl = this.propertiesService.getProperty('GRANT_VIEWER_URL');
    this.eGrantsUrl = this.propertiesService.getProperty('EGRANTS_URL');
    this.i2eURL = this.propertiesService.getProperty('I2EWEB_URL').trim();
    this.documentURL = (this.propertiesService.getProperty('DOCVIEWER_URL') || '').trim();
    const state = history.state;
    if (state?.successMessage) {
      this.saveSuccessMessage = state.successMessage;
      this.originalAmendmentConflictMessages = state.originalAmendmentConflictMessages || [];
      this.advancedDocStageRejectionMessages = state.advancedDocStageRejectionMessages || [];
      // Consume transient navigation state so browser refresh does not re-show success toast.
      history.replaceState({}, document.title);
    }
  }

  get canViewPdf(): boolean {
    return this.selectedRows.size > 0 && !!this.selectedViewDoc;
  }

  // ng-select2 fires its change via a jQuery-triggered event, not a template-bound
  // Angular output, so the disabled-state binding on the View PDF button won't
  // refresh unless we force change detection here.
  onViewDocChange(value: string | string[]): void {
    this.selectedViewDoc = Array.isArray(value) ? value[0] : value;
    this.cdr.markForCheck();
  }

  viewPDF(): void {
    const applIds = Array.from(this.selectedRows.keys());
    const isJustification = this.selectedViewDoc === 'JST';
    const endpoint = isJustification ? 'justification-pdf' : 'document-report';
    const body = isJustification ? { applIds } : { applIds, docType: this.selectedViewDoc };
    this.downloadPdf(endpoint, body, isJustification);
  }

  private downloadPdf(endpoint: string, body: { applIds: number[]; docType?: string }, isJustification: boolean): void {
    this.setJustificationWarningMessage('');
    this.loaderService.show();
    this.http.post('/i2efsws/api/v1/funding-submissions/lists/' + this.listId + '/' + endpoint,
      body, { responseType: 'blob' }).pipe(
        finalize(() => this.loaderService.hide())
      ).subscribe({
        next: (blob: Blob) => {
          if (!blob || blob.size === 0) {
            this.setJustificationWarningMessage(isJustification ? 'No justifications found for the selected grant(s).' : 'No documents found for the selected grant(s).');
            this.cdr.markForCheck();
            return;
          }
          const pdfBlob = blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
          const url = window.URL.createObjectURL(pdfBlob);
          window.open(url, 'session');
          window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
        },
        error: async (error: HttpErrorResponse) => {
          if (error.status === 404 && error.error instanceof Blob) {
            const message = await error.error.text();
            this.setJustificationWarningMessage(message || (isJustification ? 'No justifications found for the selected grant(s).' : 'No documents found for the selected grant(s).'));
            this.cdr.markForCheck();
            return;
          }
          this.logger.error(isJustification ? 'Justification PDF request failed' : 'Document PDF request failed', error);
          this.setJustificationWarningMessage(error.status === 404
            ? (isJustification ? 'Unable to generate the selected justification PDF.' : 'Unable to generate the selected document PDF.')
            : unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL')));
          this.cdr.markForCheck();
        }
      });
  }
  private setJustificationWarningMessage(message: string): void {
    this.justificationWarningMessage = message;

    if (!message) {
      return;
    }

    setTimeout(() => {
      this.justificationWarningAlertRef?.nativeElement?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 0);
  }

  private setBlockedGrantNumbers(grantNumbers: string[]): void {
    this.blockedGrantNumbers = grantNumbers;

    if (!grantNumbers?.length) {
      return;
    }

    setTimeout(() => {
      const alertEl = this.blockedGrantWarningAlertRef?.nativeElement;
      if (!alertEl) {
        return;
      }

      alertEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
      alertEl.focus({ preventScroll: true });
    }, 0);
  }

  private applySelectionDateHint(hint: string | undefined): void {
    if (hint && this.acceptedSelectionDateListId !== this.listId) {
      this.selectionDate = hint;
    }
  }

  private loadListMeta(forRemoval = false, initialListLoad = false): void {
    if (!forRemoval && !initialListLoad && this.priorityCoordinator.hasPending(this.listId)) {
      this.deferredListMetaRefresh = true;
      return;
    }
    this.cancelListMeta();
    const listId = this.listId;
    const version = this.listMetaVersion;
    const detailRequest = this.fundingSubmissionsService.getListDetail(listId);
    const historyRequest = this.fundingSubmissionsService.getListStatusHistory(listId);
    this.listMetaSubscription = forkJoin({
      detail: forRemoval ? this.fundingErrorScope.handleLocally(detailRequest) : detailRequest,
      history: forRemoval ? this.fundingErrorScope.handleLocally(historyRequest) : historyRequest
    }).pipe(
      defaultIfEmpty(null),
      map(result => {
        if (!result || (forRemoval && !Array.isArray(result.detail?.grants))) {
          throw new Error('The refreshed list was not returned.');
        }
        const removal = forRemoval ? this.removalReadback : null;
        if (removal && this.listId === listId && this.listMetaVersion === version) {
          const currentApplIds = new Set(result.detail.grants.map(grant => grant.applId));
          const missingRequested = [...removal.requestedApplIds]
            .filter(id => removal.previousApplIds.has(id) && !currentApplIds.has(id));
          if (missingRequested.some(id => removal.blockedApplIds.has(id))
            || (removal.grantsRemoved !== null && missingRequested.length !== removal.grantsRemoved)) {
            throw new Error('The removal readback does not match the removal result.');
          }
          const removed = removal.grantsRemoved === null
            ? missingRequested.length > 0
            : removal.grantsRemoved > 0;
          const removedApplIds = new Set(missingRequested);
          this.reconcileDetailPriorities(listId, null, result.detail, removed, removedApplIds);
        }
        return result;
      }),
      take(1)
    ).subscribe({
      next: ({ detail, history }) => {
        if (this.listId !== listId || this.listMetaVersion !== version) return;
        const removal = forRemoval ? this.removalReadback : null;
        this.selectionDate = detail.selectionDateName;
        this.acceptedSelectionDateListId = listId;
        this.totalGrants = detail.totalGrants ?? 0;
        this.docRecommendedTotal = detail.totalDocRecAmt ?? 0;
        this.listStatus = detail.currentStatusDescrip;
        const selectedApplIds = new Set([...this.selectedRows.keys(), ...this.pendingSelectedApplIds]);
        this.pendingSelectedApplIds = [];
        this.cachedGrants = detail.grants || [];
        this.selectedRows.clear();
        this.cachedGrants.forEach(grant => {
          if (selectedApplIds.has(grant.applId)) {
            const selectedGrant = grant as FundingSubmissionListGrantDto & { selected?: boolean };
            selectedGrant.selected = true;
            this.selectedRows.set(selectedGrant.applId, selectedGrant);
          }
        });
        // Keep each expanded component's data reference while updating its stage and other fields.
        this.detailComponentsByApplId.forEach((componentRef, applId) => {
          const index = this.cachedGrants.findIndex(grant => grant.applId === applId);
          const refreshedGrant = this.cachedGrants[index];
          if (refreshedGrant) {
            if (componentRef.instance.data?.applId === applId) {
              Object.assign(componentRef.instance.data, refreshedGrant);
              this.cachedGrants[index] = componentRef.instance.data;
              if (this.selectedRows.has(applId)) {
                this.selectedRows.set(applId, componentRef.instance.data);
              }
            } else {
              componentRef.instance.data = refreshedGrant;
            }
            if (removal && componentRef.instance.isEditMode) {
              componentRef.instance.fetchDocPriorityOptions();
            }
          } else if (removal?.requestedApplIds.has(applId) && !removal.blockedApplIds.has(applId)) {
            componentRef.destroy();
            this.detailComponentsByApplId.delete(applId);
            return;
          }
          componentRef.instance.listStatus = this.listStatus;
          componentRef.changeDetectorRef.detectChanges();
        });
        this.updateDocStatusCard(detail);
        this.listHistory = history;
        this.logger.debug('List detail:', detail);
        this.renderPriorityChanges(listId, detail.grants || [], true);
        if (removal) {
          this.removalReadback = null;
          this.removalRefreshError = '';
          this.deferredListMetaRefresh = false;
          this.priorityCoordinator.finishRemoval(listId);
        }
      },
      error: err => {
        if (this.listId !== listId || this.listMetaVersion !== version) return;
        this.logger.error('Failed to load list detail', err);
        if (forRemoval) {
          this.removalRefreshError = err instanceof HttpErrorResponse
            ? `${unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'))} Retry refresh before saving another grant.`
            : 'The removal could not be reconciled with the list. Retry refresh before saving another grant.';
          this.cdr.markForCheck();
        }
      }
    });
  }

  retryRemovalRefresh(): void {
    if (!this.removalOutcomeUnknown && this.removalReadback && this.removalReadback.listId === this.listId) {
      this.loadListMeta(true);
    }
  }

  recoverUnknownRemoval(): void {
    if (!this.removalOutcomeUnknown || !this.unknownRemovalConfirmed || !this.removalReadback) return;
    this.removalOutcomeUnknown = false;
    this.loadListMeta(true);
  }

  loadPendingFundingRecoveries(): void {
    let applIds: number[];
    try {
      applIds = this.fundingWriteRecovery.pendingApplIds(this.listId);
    } catch (error) {
      this.logger.error('Unable to inspect funding save recovery for the list', error, { listId: this.listId });
      this.fundingRecoveryError = 'Funding save recovery is unavailable or invalid. Contact support before saving.';
      this.priorityCoordinator.setRecoveryUnavailable(this.listId, true);
      return;
    }
    applIds.forEach(applId => this.priorityCoordinator.trackRecovery(this.listId, applId));
    this.fundingRecoveryError = '';
    this.priorityCoordinator.setRecoveryUnavailable(this.listId, false);
  }

  get pendingFundingGrantLabels(): string[] {
    return this.priorityCoordinator.pendingWrites(this.listId)
      .map(applId => this.cachedGrants.find(grant => grant.applId === applId)?.grantNumber || String(applId));
  }

  private cancelListMeta(): void {
    this.listMetaVersion++;
    if (this.listMetaSubscription && !this.listMetaSubscription.closed) {
      this.listMetaSubscription.unsubscribe();
    }
  }

  private onPriorityCoordinatorChange(listId: number): void {
    if (listId !== this.listId) return;
    if (this.priorityCoordinator.isRecoveryUnavailable(listId) && !this.fundingRecoveryError) {
      this.fundingRecoveryError = 'Funding save recovery is unavailable or invalid. Contact support before saving.';
    }
    if (this.priorityCoordinator.hasPending(listId) && !this.removalReadback
      && this.listMetaSubscription && !this.listMetaSubscription.closed) {
      this.cancelListMeta();
      this.deferredListMetaRefresh = true;
    }
    this.detailComponentsByApplId.forEach(componentRef => componentRef.changeDetectorRef?.detectChanges());
    this.cdr.markForCheck();
    if (!this.priorityCoordinator.hasPending(listId) && this.deferredListMetaRefresh) {
      this.deferredListMetaRefresh = false;
      this.loadListMeta();
    }
  }

  private get assignedDocAbbrevs(): string[] {
    return Array.from(new Set(
      (this.userSessionService.getDocFundingSubmissionCoordinatorDocAbbrevs() || [])
        .map(doc => doc.trim().toUpperCase())
        .filter(Boolean)
    ));
  }

  get showReviewStatus(): boolean {
    return !this.isNciDirector && (!this.docFundingListCor || this.assignedDocAbbrevs.length > 1);
  }

  private updateDocStatusCard(detail: FundingSubmissionListDetailDto): void {
    this.actualDocStatusCodes.clear();
    for (const doc of detail.docs || []) {
      const code = String(doc.currentStatusCode || '').trim().toUpperCase();
      if (doc.nonId != null && code) {
        this.actualDocStatusCodes.set(doc.nonId, code);
      }
    }
    const incompleteDocs = new Set<number>();
    for (const grant of detail.grants || []) {
      if (!this.actualDocStatusCodes.has(grant.docNonId)) {
        incompleteDocs.add(grant.docNonId);
      }
    }
    if (incompleteDocs.size) {
      this.logger.warn('Review Status stage and Send by DOC withheld for grants without matching actual DOC status metadata', {
        listId: this.listId, docNonIds: Array.from(incompleteDocs)
      });
    }
    this.docStatusColumns = this.buildDocStatusColumns(detail.grants || []);
    this.cdr.markForCheck();
  }

  // FS-2712: the DOC stage comes only from actual docs[].currentStatusCode; projected grant
  // statuses are never used to infer it. Returns null when the DOC's status metadata is unknown.
  private getDocReviewStatus(grant: FundingSubmissionListGrantDto): string | null {
    const code = this.actualDocStatusCodes.get(grant?.docNonId);
    return code ? this.normalizeGrantReviewStatus(code) : null;
  }

  private buildDocStatusColumns(grants: FundingSubmissionListGrantDto[]): any[][] {
    const assignedDocs = this.docFundingListCor ? new Set(this.assignedDocAbbrevs) : null;
    const docMap = new Map<string, { doc: string; count: number; statusRank: number; statusKnown: boolean }>();
    for (const g of grants) {
      const doc = g.doc || '';
      if (assignedDocs && !assignedDocs.has(doc.trim().toUpperCase())) {
        continue;
      }
      const status = this.getDocReviewStatus(g);
      const statusRank = status ? this.getReviewStatusRank(status) : 0;
      if (!docMap.has(doc)) docMap.set(doc, { doc, count: 0, statusRank, statusKnown: true });
      const entry = docMap.get(doc);
      entry.count++;
      entry.statusRank = Math.max(entry.statusRank, statusRank);
      entry.statusKnown = entry.statusKnown && status != null;
    }
    const items = Array.from(docMap.values()).map(e => {
      const status = e.statusKnown ? this.getReviewStatusByRank(e.statusRank) : '';
      return {
        doc: e.doc,
        count: e.count,
        status,
        countDisplay: this.docFundingListCor
          ? String(e.count)
          : this.getDocStatusCountDisplay(e.doc, e.count, status, grants)
      };
    }).sort((left, right) => left.doc.localeCompare(right.doc));
    const currentReviewStatus = this.getCurrentReviewStatus(grants);
    this.currentReviewStatus = currentReviewStatus;
    this.isCurrentStatusDraft = currentReviewStatus === 'Draft'
      && (grants || []).every(grant => this.getDocReviewStatus(grant) != null);
    const columns: any[][] = [];
    for (let i = 0; i < items.length; i += 4) {
      columns.push(items.slice(i, i + 4));
    }
    return columns;
  }

  private getDocStatusCountDisplay(
    doc: string,
    totalCount: number,
    status: string,
    grants: FundingSubmissionListGrantDto[]
  ): string {
    if (status !== 'NCI Director Review') {
      return String(totalCount);
    }

    // FS-2712: the card uses the actual DOC stage, but only Pay grants projected in
    // NCI Director Review count as sent; non-Pay grants remain in OEFIA Review.
    const directorReviewCount = (grants || []).filter(grant => {
      const sameDoc = String(grant?.doc || '').trim() === doc;
      return sameDoc
        && this.normalizeGrantReviewStatus(grant?.reviewStatus) === 'NCI Director Review'
        && this.isGrantDocDecisionPay(grant);
    }).length;

    return `${directorReviewCount}/${totalCount}`;
  }

  // Computes the overall actual DOC review status for the displayed grants using precedence:
  // NCI Director Review > OEFIA Review > DOC Review > Draft.
  private getCurrentReviewStatus(grants: FundingSubmissionListGrantDto[]): string {
    let highestStatusRank = 0;
    for (const grant of grants || []) {
      const status = this.getDocReviewStatus(grant);
      if (status) {
        highestStatusRank = Math.max(highestStatusRank, this.getReviewStatusRank(status));
      }
    }
    return this.getReviewStatusByRank(highestStatusRank);
  }

  // Normalizes backend grant-level review status text (e.g. "Under DOC Review") to the
  // 4 statuses supported by the Review Status card.
  private normalizeGrantReviewStatus(reviewStatus: string | null | undefined): string {
    const normalized = (reviewStatus || '').trim().toLowerCase();
    if (!normalized || normalized.includes('draft')) return 'Draft';
    if (normalized.includes('oefia')) return 'OEFIA Review';
    if (normalized.includes('director')) return 'NCI Director Review';
    if (normalized.includes('doc')) return 'DOC Review';
    return 'Draft';
  }

  private getReviewStatusRank(status: string): number {
    if (status === 'DOC Review') return 1;
    if (status === 'OEFIA Review') return 2;
    if (status === 'NCI Director Review') return 3;
    return 0;
  }

  private getReviewStatusByRank(rank: number): string {
    if (rank === 1) return 'DOC Review';
    if (rank === 2) return 'OEFIA Review';
    if (rank === 3) return 'NCI Director Review';
    return 'Draft';
  }

  private readonly docStatusIcons: Record<string, string> = {
    'Draft': 'fa-pencil-alt',
    'DOC Review': 'fa-hourglass-half',
    'OEFIA Review': 'fa-thumbs-up',
    'NCI Director Review': 'fa-arrow-right'
  };

  getDocStatusIcon(status: string): string {
    return this.docStatusIcons[status] || 'fa-hourglass-half';
  }

  getDocStatusClass(status: string): string {
    return 'status-' + (status || '').toLowerCase().replace(/\s+/g, '-');
  }

  /**
   * Display CODE vs NAME Reconciliation (2026-08-25): resolves a raw docDecision CODE to its
   * human-readable NAME via docDecisionDisplayMap (built from FundingSubmDropdownLookupService's
   * docDecision options), falling back to the raw code if no match is found so an unrecognized
   * value never throws or renders blank.
   */
  private resolveDocDecisionDisplay(code: string): string {
    if (!code) {
      return '';
    }
    return this.docDecisionDisplayMap.get(code) ?? code;
  }

  static formatNciDecision(grant: FundingSubmissionListGrantDto): string {
    return formatNciDecision(grant);
  }

  static formatReviewStatusWithDate(
    reviewStatus: string | null | undefined,
    reviewStatusDate: Date | string | null | undefined
  ): string {
    if (!reviewStatus) return '';
    const formattedDate = formatFundingSubmissionDate(reviewStatusDate);
    return formattedDate ? `${reviewStatus} ${formattedDate}` : reviewStatus;
  }

  private static escapeReviewStatusHtml(value: string): string {
    const escapedCharacters: { [character: string]: string } = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      '\'': '&#39;'
    };
    return value.replace(/[&<>"']/g, character => escapedCharacters[character]);
  }

  ngAfterViewInit(): void {
    this.dtOptions = {
      pagingType: 'full_numbers',
      pageLength: 100,
      serverSide: false,
      processing: false,
      ajax: (dataTablesParameters: any, callback) => {
        this.throttle.invoke(this, dataTablesParameters, callback, this.ajaxCall);
      },
      scrollX: true,
      scrollY: '70vh',
      scrollCollapse: true,
      autoWidth: false,
      language: {
        paginate: {
          first: '<i class="far fa-chevron-double-left" title="First"></i>',
          previous: '<i class="far fa-chevron-left" title="Previous"></i>',
          next: '<i class="far fa-chevron-right" title="Next"></i>',
          last: '<i class="far fa-chevron-double-right" title="Last"></i>'
        }
      },
      columns: [
        {
          title: '',
          data: 'applId',
          orderable: false,
          width: '30px',
          className: 'all select-checkbox',
          render: () => ''
        }, // 0
        {
          title: 'Abs',
          data: 'abstractAvailable',
          width: '40px',
          defaultContent: '',
          render: (data: boolean) => data ? 'Y' : ''
        }, // 1
        {
          title: 'SS',
          data: 'summaryStatementAvailable',
          width: '40px',
          defaultContent: '',
          render: (data: boolean) => data ? 'Y' : ''
        }, // 2
        {
          title: 'Jus.',
          data: 'justificationAvailable',
          width: '40px',
          defaultContent: '',
          render: (data: boolean) => data == true ? 'Y' : ''
        }, // 3
        {
          title: 'Grant Number',
          data: 'grantNumber',
          width: '140px',
          ngTemplateRef: { ref: this.fullGrantNumberRenderer },
          className: 'all'
        }, // 4
        {
          title: 'DOC',
          data: 'doc',
          width: '50px',
          defaultContent: ''
        }, // 5
        {
          title: 'Review status',
          data: 'reviewStatus',
          width: '100px',
          defaultContent: '',
          render: (data: string | null | undefined, type: string, row: FundingSubmissionListGrantDto): string | null | undefined => {
            if (type === 'display') {
              return SearchListsComponent.escapeReviewStatusHtml(
                SearchListsComponent.formatReviewStatusWithDate(data, row?.reviewStatusDate)
              );
            }
            if (type === 'filter') {
              return SearchListsComponent.formatReviewStatusWithDate(data, row?.reviewStatusDate);
            }
            return data;
          }
        }, // 6
        {
          title: 'Budget Categories',
          data: 'budgetCategories',
          width: '110px',
          defaultContent: ''
        }, // 7
        {
          title: 'PI',
          data: 'piName',
          width: '130px',
          render: (data: string, _t: any, row: any) => data ? `<a href="mailto:${row.piEmail}?subject=${row.grantNumber} - ${row.piName}">${data}</a>` : ''
        }, // 8
        {
          title: 'Institution',
          data: 'institution',
          width: '150px',
          defaultContent: ''
        }, // 9
        {
          title: 'Project Title',
          data: 'projectTitle',
          width: '180px',
          defaultContent: ''
        }, // 10
        {
          title: 'IMPAC II Status',
          data: 'impacStatusDescrip',
          width: '100px',
          defaultContent: ''
        }, // 11
        {
          title: 'NCAB',
          data: 'ncabDate',
          width: '70px',
          defaultContent: '',
          render: (data: any, type: any) => {
            if (!data) return '';
            const d = new Date(data);
            return isNaN(d.getTime()) ? data : `${d.getMonth() + 1}/${d.getFullYear()}`;
          }
        }, // 12
        {
          title: 'Pctl',
          data: 'percentile',
          width: '50px',
          defaultContent: '',
          render: (data: number) => data != null ? `${data}%` : ''
        }, // 13
        {
          title: 'PriScr',
          data: 'priorityScoreDisplay',
          width: '90px',
          defaultContent: ''
        }, // 14
        {
          title: 'ESI',
          data: 'esiFlag',
          width: '50px',
          render: (data: boolean) => data === true ? 'Yes' : data === false ? 'No' : ''
        }, // 15
        {
          title: 'Application TC Est',
          data: 'applicationTotalCostEstimate',
          width: '110px',
          defaultContent: ''
        }, // 16
        {
          title: 'NCI Decision',
          data: 'nciDecision',
          width: '250px',
          defaultContent: '',
          ngTemplateRef: { ref: this.nciDecisionRenderer },
          render: (data: string | null | undefined, type: string, row: FundingSubmissionListGrantDto) => {
            if (type === 'display') {
              return '';
            }
            if (type === 'filter') {
              return SearchListsComponent.formatNciDecision(row);
            }
            return data;
          }
        }, // 17
        {
          title: 'DOC Decision',
          data: 'docDecision',
          width: '90px',
          defaultContent: '',
          render: (data: string) => this.resolveDocDecisionDisplay(data)
        }, // 18
        {
          title: 'DOC Priority',
          data: 'docPriority',
          width: '80px',
          defaultContent: ''
        }, // 19
        {
          title: 'DOC Rec. $',
          data: 'docRecommendedAmount',
          width: '90px',
          defaultContent: '',
          render: (data: number) => data != null ? '$' + Number(data).toLocaleString('en-US') : ''
        }, // 20
        {
          title: 'DOC Rec. % Red.',
          data: 'docRecommendedReductionPct',
          width: '95px',
          defaultContent: '',
          render: (data: number) => data != null ? `${data}%` : ''
        }, // 21
        {
          title: 'DOC/NCI Sel',
          data: 'docNciSelectionName',
          width: '100px',
          defaultContent: ''
        }, // 22
        {
          title: '2Yr R01',
          data: 'twoYearAnnualFundingR01Flag',
          width: '160px',
          defaultContent: '',
          render: (data: any, type: string, row: FundingSubmissionListGrantDto) => {
            if (type !== 'display') {
              return data;
            }

            const rawValue = row?.annualFundingR01;
            if (rawValue === undefined) {
              return data ? 'Y' : '';
            }
            if (rawValue === 'Yes') {
              return 'Y';
            }
            return rawValue === 'No' ? 'N' : '';
          }
        }, // 23
        {
          title: 'Annual or MYF',
          data: 'annualOrMyfName',
          width: '90px',
          defaultContent: ''
        }, // 24
        {
          title: 'Recused',
          data: 'recusedFlag',
          width: '70px',
          defaultContent: '',
          render: (data: any) => data ? 'Y' : ''
        }, // 25
        {
          title: 'NOFO',
          data: 'nofo',
          width: '80px',
          defaultContent: '',
          ngTemplateRef: { ref: this.foaCellRender }
        }, // 26
        {
          title: 'Date Added',
          data: 'dateAdded',
          width: '120px',
          defaultContent: '',
          render: (data: any) => {
            if (!data) return '';
            const d = new Date(data);
            if (isNaN(d.getTime())) return data;
            const mm = String(d.getMonth() + 1).padStart(2, '0');
            const dd = String(d.getDate()).padStart(2, '0');
            const hh = String(d.getHours()).padStart(2, '0');
            const min = String(d.getMinutes()).padStart(2, '0');
            return `${mm}/${dd}/${d.getFullYear()} ${hh}:${min}`;
          }
        }, // 27
        {
          title: 'Added By',
          data: 'addedByName',
          width: '80px',
          defaultContent: '',
          render: (data: string, _t: any, row: any) => data ? `<a href="mailto:${row.addedByEmail}?subject=${row.grantNumber} - ${row.piName}">${data}</a>` : ''
        }, // 28
        {
          title: 'Action',
          data: null,
          orderable: false,
          width: '60px',
          className: 'all',
          render: (_data: any, _type: any, row: any) => {
            const expandedIcon = this.detailComponentsByApplId.has(row?.applId)
              ? 'fa-minus-circle'
              : 'fa-plus-circle';
            return `<button class="btn btn-link p-0 toggle-details d-block mx-auto mb-3" title="Details"><i class="far ${expandedIcon} fa-lg"></i></button>`;
          }
        }, // 29
      ],
      dom: '<"dt-controls dt-top"l<"ms-4"i><"ms-auto"B<"d-inline-block"p>>>rt<"dt-controls"<"me-auto"i>p>',
      buttons: [
        {
          className: 'btn-reset',
          titleAttr: 'Reset Table',
          text: '<i class="fas fa-undo me-1"></i>Reset Table',
          action: this.onResetTableClick.bind(this)
        },
        {
          extend: 'excel',
          className: 'btn-excel btn-export-all',
          titleAttr: 'Export',
          text: '</i>Export',
          title: null,
          header: true,
          action: this.exportGrantListResults.bind(this),
          exportOptions: { columns: Array.from({ length: 28 }, (_, i) => i + 1) }
        }
      ],
      order: [
        [5, 'asc'],
        [19, 'asc']
      ],
      fixedColumns: { left: 1, right: 1 },
      initComplete: () => {
        this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
          this.bindSimpleUnsavedTableGuard(dt);
          this.bindHorizontalDragScroll(dt);
        });
      },
      rowCallback: (row: Node, data: any) => {
        this.dtOptions.columns.forEach((column: any, ind: number) => {
          if (column.ngTemplateRef) {
            const cell = row.childNodes.item(ind);
            if (cell && cell.childNodes.length > 1) {
              $(cell.childNodes.item(0)).remove();
            }
          }
        });
        const $cb = $('.select-checkbox', row);
        if ((data as any).selected) {
          $cb.addClass('selected');
        } else {
          $cb.removeClass('selected');
        }
      },
      headerCallback: (thead: Node, _data: any[]) => {
        // Reset header checkbox state on every draw; re-wired in drawCallback using the full container
        $('.select-checkbox', thead).removeClass('selected').off('click');
      },
      drawCallback: () => {
        setTimeout(() => {
          if (this.dtElement?.dtInstance) {
            this.dtElement.dtInstance.then((dt: DataTables.Api) => {

              this.realignDataTableColumns();
              this.bindSimpleUnsavedTableGuard(dt);
              this.bindHorizontalDragScroll(dt);

              // Export button is index 1 now that Reset Table occupies index 0.
              this.updateExportButtonState(dt);

              // Use container so fixedColumns clones are included
              const $container = $(dt.table(0).container());
              this.stampCheckboxApplIds(dt, $container);

              // Sorting by column headers should always clear current selections.
              $container
                .off('click.clearOnSort', 'thead th.sorting, thead th.sorting_asc, thead th.sorting_desc')
                .on('click.clearOnSort', 'thead th.sorting, thead th.sorting_asc, thead th.sorting_desc', () => {
                  this.clearSelections(dt, $container);
                });

              $container.find('thead .select-checkbox').off('click').on('click', () => {
                const $hdr = $container.find('thead .select-checkbox');
                if ($hdr.first().hasClass('selected')) {
                  $hdr.removeClass('selected');
                  $container.find('tbody .select-checkbox').removeClass('selected');
                  dt.rows().every(function() { (this.data() as any).selected = false; });
                  this.selectedRows.clear();
                } else {
                  $hdr.addClass('selected');
                  $container.find('tbody .select-checkbox').addClass('selected');
                  dt.rows().every(function() { (this.data() as any).selected = true; });
                  dt.rows().data().toArray().forEach((d: any) => this.selectedRows.set(d.applId, d));
                }
              });

              // Delegate from container so clone-table clicks resolve correctly
              $container.off('click', 'tbody .select-checkbox').on('click', 'tbody .select-checkbox', (e) => {
                const applIdAttr = this.resolveCheckboxApplId(dt, e.currentTarget as Element);
                if (!applIdAttr) return;

                const currentRows = dt.rows({ page: 'current', order: 'current', search: 'applied' }).data().toArray() as any[];
                const d = currentRows.find((row: any) => String(row?.applId) === applIdAttr);
                if (!d) return;

                d.selected = !d.selected;
                $container.find(`tbody .select-checkbox[data-applid="${applIdAttr}"]`).toggleClass('selected', d.selected);
                d.selected ? this.selectedRows.set(d.applId, d) : this.selectedRows.delete(d.applId);
              });

              $(dt.table(0).body())
                .off('click', '.toggle-details')
                .on('click', '.toggle-details', (event) => {
                  const tr = $(event.currentTarget).closest('tr');
                  const row = dt.row(tr);
                  const runToggle = () => {
                    const rowData = row.data() as any;
                    const applId = rowData?.applId;

                    if (row.child.isShown()) {
                      this.detailComponentsByApplId.get(applId)?.destroy?.();
                      this.detailComponentsByApplId.delete(applId);
                      row.child.hide();
                      tr.removeClass('shown');
                      $(window).off('resize.detailSticky');
                      $(event.currentTarget).find('i').removeClass('fa-minus-circle').addClass('fa-plus-circle');
                    } else {

                      // Create Angular component host element
                      const hostElement = document.createElement('div');
                      // Sticky/width goes on this plain div, not the <td> — table-layout:fixed
                      // ignores inline width on colspanned cells, and sticky needs a non-table element
                      hostElement.classList.add('detail-row-sticky');

                      // Create Angular component dynamically
                      const componentRef =
                        createComponent(GrantDetailComponent, {
                          environmentInjector: this.environmentInjector,
                          hostElement: hostElement
                        });
                      componentRef.instance.data = rowData;
                      componentRef.instance.listId = this.listId;
                      componentRef.instance.listStatus = this.listStatus;
                      componentRef.instance.priorityCoordinator = this.priorityCoordinator;
                      componentRef.instance.close.subscribe(() => {
                        const currentRow = dt.row((_index: number, data: FundingSubmissionListGrantDto) =>
                          data?.applId === applId);
                        const currentTr = $(currentRow.node());
                        this.handleDetailRowClose(componentRef, applId, currentRow, currentTr,
                          currentTr.find('.toggle-details i'));
                      });
                      // Cancel (either path) reverts GrantDetailComponent to read-only and
                      // stays open — no row teardown here. Deliberately a no-op with respect to
                      // DOM teardown: do NOT call componentRef.destroy(), row.child.hide(), or
                      // tr.removeClass('shown'). The chevron-collapse `close` subscriber above
                      // is unchanged and remains the only path that tears the row down.
                      componentRef.instance.editModeExited.subscribe(() => this.handleDetailEditModeExited());
                      // `saved` fires after every successful save (funding-fields and/or
                      // justification-only) once GrantDetailComponent has fully mutated the
                      // shared `rowData` object — redraw this row so the grid's own cells pick
                      // up the change immediately, without a page reload. No teardown here: the
                      // row must stay expanded, unlike the `close` (collapse) path above.
                      componentRef.instance.saved.subscribe(() => {
                        const currentRow = dt.row((_index: number, data: FundingSubmissionListGrantDto) =>
                          data?.applId === applId);
                        this.handleDetailSaved(currentRow);
                      });

                      // Run Angular change detection
                      componentRef.changeDetectorRef.detectChanges();
                      this.detailComponentsByApplId.set(applId, componentRef);

                      // Give the Angular component to DataTables
                      row.child(hostElement).show();
                      tr.addClass('shown');
                      // Pin the detail row to the visible scroll viewport so it stays
                      // in view (and spans full width) while the parent table scrolls horizontally
                      const applyStickyWidth = () => {
                        const scrollBodyWidth = $container.find('.dataTables_scrollBody').width();
                        if (scrollBodyWidth) $(hostElement).css('width', scrollBodyWidth + 'px');
                      };
                      applyStickyWidth();
                      $(window).on('resize.detailSticky', applyStickyWidth);
                      $(event.currentTarget).find('i').removeClass('fa-plus-circle').addClass('fa-minus-circle');
                    }
                  };

                  this.executeWithUnsavedGuard(runToggle);
                });
            });
          }
        }, 100);
      }
    };
    if (this.isNciDirector) {
      this.dtOptions.columns = this.dtOptions.columns.slice(1, -1);
      const exportButton = (this.dtOptions.buttons as any[])
        .find(button => (button.className || '').includes('btn-export-all'));
      exportButton.exportOptions.columns = Array.from(
        { length: this.dtOptions.columns.length }, (_, index) => index);
      this.dtOptions.fixedColumns = { left: 0, right: 0 };
    }
    setTimeout(() => this.dtTrigger.next(null));
  }

  private updateExportButtonState(dt: DataTables.Api): void {
    const exportButton = (dt as any).button(1);
    dt.rows().count() > 0 ? exportButton.enable() : exportButton.disable();
  }

  ajaxCall($this: SearchListsComponent, _dataTablesParameters: any, callback: any): void {
    let grants = $this.cachedGrants;
    if ($this.isNciDirector) {
      grants = grants.filter(grant => $this.matchesNciTab(grant));
    }
    if ($this.filteredDoc) {
      grants = grants.filter(g => g.doc === $this.filteredDoc);
    }
    callback({ recordsTotal: grants.length, recordsFiltered: grants.length, data: grants });
  }

  private matchesNciTab(grant: FundingSubmissionListGrantDto): boolean {
    switch (this.selectedNciTab) {
      case 'pending':
        return this.normalizeGrantReviewStatus(grant.reviewStatusCode || grant.reviewStatus) === 'NCI Director Review'
          && !grant.nciDecision?.trim()
          && grant.recusedFlag !== true;
      case 'approved':
        return grant.nciDecision === 'Approve';
      case 'hold':
        return grant.nciDecision === 'Hold';
      case 'rejected':
        return grant.nciDecision === 'Rejected';
      case 'recusals':
        return grant.recusedFlag === true;
      default:
        return true;
    }
  }

  onNciTabChange(tabId: NciTabId): void {
    if (!this.isNciDirector || this.selectedNciTab === tabId) {
      return;
    }
    this.selectedNciTab = tabId;
    this.filteredDoc = null;
    this.selectedRows.clear();
    this.cachedGrants.forEach((grant: any) => grant.selected = false);
    this.clearExpandedDetails();
    this.dtElement?.dtInstance?.then(dt => {
      this.clearSelections(dt);
      dt.ajax.reload();
    });
  }

  private clearExpandedDetails(): void {
    this.detailComponentsByApplId.forEach(componentRef => componentRef?.destroy?.());
    this.detailComponentsByApplId.clear();
  }

  private hasUnsavedDetailEdits(): boolean {
    for (const compRef of this.detailComponentsByApplId.values()) {
      if (compRef?.instance?.isSaveInProgress?.()) {
        continue;
      }
      if (compRef?.instance?.hasUnsavedChanges && compRef.instance.hasUnsavedChanges()) {
        return true;
      }
    }
    return false;
  }

  private consumeChildLeavePromptSuppression(): boolean {
    for (const compRef of this.detailComponentsByApplId.values()) {
      if (compRef?.instance?.consumeSuppressNextLeavePrompt?.()) {
        return true;
      }
    }
    return false;
  }

  onFundingDocumentNavigationConfirmed(): void {
    this.discardUnsavedDetailEdits();
  }

  private discardUnsavedDetailEdits(): void {
    for (const compRef of this.detailComponentsByApplId.values()) {
      if (compRef?.instance?.forceDiscardAndClose && compRef.instance.hasUnsavedChanges?.()) {
        compRef.instance.forceDiscardAndClose();
      }
    }
  }

  // GrantDetailComponent's `close` output means "tear this row down" — actual chevron-collapse
  // teardown. Extracted (rather than left as an inline arrow function) so it can be unit-tested
  // directly in isolation from the DataTables-driven `.toggle-details` click wiring.
  private handleDetailRowClose(componentRef: any, applId: number, row: any, tr: JQuery, toggleIcon: JQuery): void {
    componentRef.destroy();
    this.detailComponentsByApplId.delete(applId);
    if (row.child.isShown()) {
      row.child.hide();
      tr.removeClass('shown');
      toggleIcon.removeClass('fa-minus-circle').addClass('fa-plus-circle');
    }
  }

  // GrantDetailComponent's `editModeExited` output means "edit mode ended (Cancel), no teardown
  // needed" — deliberately a no-op with respect to DOM teardown.
  private handleDetailEditModeExited(): void {
    // Intentionally no-op: Cancel reverts GrantDetailComponent to read-only in place;
    // the row/section must remain expanded, unlike the `close` (collapse) path above.
  }

  // GrantDetailComponent's `saved` output means "the row's underlying data object was just
  // mutated in place" — DataTables caches rendered <td> content and does not auto-reflect
  // in-place JS object mutation, so an explicit invalidate()+draw() is required. Must NOT tear
  // down or collapse the detail row — unlike handleDetailRowClose(), row.child/tr classes are
  // left untouched.
  private handleDetailSaved(row: any): void {
    row.invalidate().draw(false);
  }

  private reconcileDetailPriorities(
    listId: number, savedApplId: number | null, detail: FundingSubmissionListDetailDto,
    resetOrder: boolean, removedApplIds: Set<number> = new Set()
  ): void {
    if (listId !== this.listId) {
      throw new Error('The list changed before DOC priorities could be refreshed.');
    }
    if (!Array.isArray(detail.grants)) {
      throw new Error('The refreshed DOC priorities were not returned.');
    }
    const priorities = new Map(detail.grants.map(grant => [grant.applId, grant.docPriority]));
    if (this.cachedGrants.some(grant => !priorities.has(grant.applId) && !removedApplIds.has(grant.applId))) {
      throw new Error('A displayed grant is not present in the refreshed list.');
    }
    const prioritiesChanged = this.cachedGrants.length !== detail.grants.length
      || this.cachedGrants.some(grant => !priorities.has(grant.applId)
        || String(grant.docPriority ?? '') !== String(priorities.get(grant.applId) ?? ''));
    for (const [applId, componentRef] of this.detailComponentsByApplId) {
      if (componentRef.instance?.data && !priorities.has(applId) && !removedApplIds.has(applId)) {
        throw new Error('An open grant is not present in the refreshed list.');
      }
    }
    const savedDoc = detail.grants.find(grant => grant.applId === savedApplId)?.doc;
    const docPrioritiesChanged = savedApplId != null && this.cachedGrants.some(grant =>
      grant.doc === savedDoc && priorities.has(grant.applId)
      && String(grant.docPriority ?? '') !== String(priorities.get(grant.applId) ?? ''));
    const order = resetOrder || docPrioritiesChanged ? this.docPriorityOrder() : null;
    const updatePriority = (grant: FundingSubmissionListGrantDto): void => {
      if (grant && priorities.has(grant.applId)) {
        grant.docPriority = priorities.get(grant.applId);
      }
    };
    this.cachedGrants.forEach(updatePriority);
    this.selectedRows.forEach(updatePriority);
    this.detailComponentsByApplId.forEach((componentRef, applId) => {
      if (applId !== savedApplId && priorities.has(applId) && !componentRef.instance.fundingRecoveryState) {
        componentRef.instance.rebaseDocPriority(priorities.get(applId), prioritiesChanged);
        componentRef.changeDetectorRef.detectChanges();
      }
    });
    if (savedApplId != null) {
      if (this.listMetaSubscription && !this.listMetaSubscription.closed) {
        this.deferredListMetaRefresh = true;
      }
      this.cancelListMeta();
      // Reconcile before a later justification operation can fail without emitting `saved`.
      this.updateDocStatusCard(detail);
      this.docRecommendedTotal = detail.totalDocRecAmt ?? 0;
    }
    if (order) this.pendingPriorityOrder = order;
    this.renderPriorityChanges(listId, detail.grants, false);
  }

  private docPriorityOrder(): Array<Array<string | number>> {
    const columns = this.dtOptions.columns as Array<{ data?: string }> | undefined;
    const doc = columns?.findIndex(column => column.data === 'doc') ?? -1;
    const priority = columns?.findIndex(column => column.data === 'docPriority') ?? -1;
    if (doc < 0 || priority < 0) {
      throw new Error('The DOC priority table columns could not be found.');
    }
    return [[doc, 'asc'], [priority, 'asc']];
  }

  private renderPriorityChanges(listId: number, grants: FundingSubmissionListGrantDto[], reload: boolean): void {
    const version = ++this.priorityRenderVersion;
    const priorities = new Map(grants.map(grant => [grant.applId, grant.docPriority]));
    this.dtElement?.dtInstance?.then(dt => {
      if (this.destroyed || this.listId !== listId || this.priorityRenderVersion !== version) return;
      if (this.pendingPriorityOrder) {
        dt.order(this.pendingPriorityOrder);
        this.pendingPriorityOrder = null;
      }
      if (reload) {
        dt.ajax.reload(() => this.restoreExpandedDetails(dt, listId), false);
      } else {
        dt.rows().every(function() {
          const grant = this.data() as FundingSubmissionListGrantDto;
          if (grant && priorities.has(grant.applId)) grant.docPriority = priorities.get(grant.applId);
        });
        dt.rows().invalidate().draw(false);
      }
    });
  }

  private restoreExpandedDetails(dt: DataTables.Api, listId: number): void {
    if (this.destroyed || this.listId !== listId) return;
    const components = this.detailComponentsByApplId;
    dt.rows().every(function() {
      const grant = this.data() as FundingSubmissionListGrantDto;
      const componentRef = components.get(grant?.applId);
      const host = componentRef?.location?.nativeElement;
      if (host) {
        this.child(host).show();
        $(this.node()).addClass('shown').find('.toggle-details i')
          .removeClass('fa-plus-circle').addClass('fa-minus-circle');
      }
    });
  }

  private blurActiveElement(): void {
    const activeElement = document.activeElement as HTMLElement | null;
    activeElement?.blur?.();
  }


  private executeWithUnsavedGuard(action: () => void): void {
    this.executeWithUnsavedGuardOptions(action);
  }

  private executeWithUnsavedGuardOptions(action: () => void, onCancel?: () => void): void {
    if (!this.hasUnsavedDetailEdits()) {
      action();
      return;
    }

    this.pendingGuardedAction = action;
    this.pendingGuardCancelAction = onCancel || null;
    this.blurActiveElement();
    this.unsavedWarningModalRef = this.modalService.open(this.unsavedChangesWarningModalRef, { centered: true });
  }

  private bindGlobalNavigationUnsavedGuard(): void {
    if (this.globalAnchorGuardCaptureHandler) {
      return;
    }

    this.globalAnchorGuardCaptureHandler = (event: MouseEvent) => {
      this.handleGlobalAnchorNavigationIntent(event);
    };
    document.addEventListener('click', this.globalAnchorGuardCaptureHandler, true);
  }

  private handleGlobalAnchorNavigationIntent(event: MouseEvent): void {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    const clickedEl = event.target as HTMLElement;
    if (!clickedEl) {
      return;
    }

    const anchor = clickedEl.closest('a[href]') as HTMLAnchorElement;
    if (!anchor) {
      return;
    }

    const navigationAction = this.buildGlobalAnchorNavigationAction(anchor);
    if (!navigationAction) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    (event as any).stopImmediatePropagation?.();

    if (this.unsavedWarningModalRef) {
      return;
    }

    this.executeWithUnsavedGuardOptions(navigationAction);
  }

  private buildGlobalAnchorNavigationAction(anchor: HTMLAnchorElement): (() => void) | null {
    if (!this.hasUnsavedDetailEdits()) {
      return null;
    }

    if (!this.shouldGuardGlobalAnchorNavigation(anchor)) {
      return null;
    }

    const destination = new URL(anchor.href, window.location.href);
    return () => window.location.assign(destination.href);
  }

  private shouldGuardGlobalAnchorNavigation(anchor: HTMLAnchorElement): boolean {
    if (anchor.hasAttribute('routerLink') || anchor.hasAttribute('ng-reflect-router-link')) {
      return false;
    }

    if (anchor.hasAttribute('download')) {
      return false;
    }

    const target = (anchor.getAttribute('target') || '').trim().toLowerCase();
    if (target && target !== '_self') {
      return false;
    }

    const rawHref = (anchor.getAttribute('href') || '').trim();
    if (!rawHref) {
      return false;
    }

    const loweredHref = rawHref.toLowerCase();
    if (loweredHref.startsWith('javascript:') || loweredHref.startsWith('mailto:') || loweredHref.startsWith('tel:')) {
      return false;
    }

    const destination = new URL(anchor.href, window.location.href);
    const current = new URL(window.location.href);

    if (destination.href === current.href) {
      return false;
    }

    // Ignore same-page anchor toggles; they do not leave the current screen.
    if (destination.pathname === current.pathname && destination.search === current.search && destination.hash !== current.hash) {
      return false;
    }

    return true;
  }

  private bindSimpleUnsavedTableGuard(dt: DataTables.Api): void {
    const container = dt.table(0).container();
    if (!container) return;

    if (this.tableGuardContainerEl && this.tableGuardCaptureHandler) {
      this.tableGuardContainerEl.removeEventListener('click', this.tableGuardCaptureHandler, true);
    }

    this.tableGuardContainerEl = container as HTMLElement;
    this.tableGuardCaptureHandler = (event: Event) => {
      const clickedEl = event.target as HTMLElement;
      if (!clickedEl) return;

      const pageNode = clickedEl.closest(this.tablePageIntentSelector) as HTMLElement;
      const sortHeader = clickedEl.closest(this.tableSortIntentSelector) as HTMLElement;
      if (!pageNode && !sortHeader) return;

      if (!this.hasUnsavedDetailEdits()) return;

      event.preventDefault();
      event.stopPropagation();
      (event as any).stopImmediatePropagation?.();

      if (this.unsavedWarningModalRef) {
        return;
      }

      let action: (() => void) | null = null;
      if (pageNode) {
        if (pageNode.classList.contains('disabled') || pageNode.classList.contains('active')) return;
        action = this.buildPaginationIntentAction(dt, pageNode);
      } else if (sortHeader) {
        action = this.buildSortIntentAction(dt, sortHeader);
      }

      if (!action) return;
      this.executeWithUnsavedGuardOptions(action);
    };

    this.tableGuardContainerEl.addEventListener('click', this.tableGuardCaptureHandler, true);
  }

  private buildSortIntentAction(dt: DataTables.Api, sortHeader: HTMLElement): (() => void) | null {
    // With FixedColumns enabled, clicks can come from cloned headers where
    // index() is clone-local. Prefer DataTables' original column index.
    const dtColumnAttr = sortHeader.getAttribute('data-dt-column');
    const parsedDtColumn = dtColumnAttr != null ? Number(dtColumnAttr) : NaN;
    const fallbackIndex = $(sortHeader).index();
    const columnIndex = !isNaN(parsedDtColumn) ? parsedDtColumn : fallbackIndex;
    if (columnIndex < 0 || isNaN(columnIndex)) return null;

    const settings = dt.settings()[0] as any;
    if (settings?.aoColumns?.[columnIndex]?.bSortable === false) {
      return null;
    }

    const nextDir: 'asc' | 'desc' = sortHeader.classList.contains('sorting_asc') ? 'desc' : 'asc';
    return () => {
      this.clearSelections(dt);
      dt.order([columnIndex, nextDir]).draw(false);
    };
  }

  private clearSelections(dt: DataTables.Api, container?: JQuery<HTMLElement>): void {
    this.selectedRows.clear();
    dt.rows().every(function() {
      const rowData = this.data() as any;
      if (rowData) {
        rowData.selected = false;
      }
    });

    const $container = container || $(dt.table(0).container());
    $container.find('thead .select-checkbox').removeClass('selected');
    $container.find('tbody .select-checkbox').removeClass('selected');
  }

  private stampCheckboxApplIds(dt: DataTables.Api, container: JQuery<HTMLElement>): void {
    const currentRows = dt.rows({ page: 'current', order: 'current', search: 'applied' }).data().toArray() as any[];
    container.find('tbody').each(function() {
      const $checkboxCells = $(this).find('td.select-checkbox');
      $checkboxCells.each((checkboxIndex: number, cellEl: Element) => {
        let applIdValue = '';
        const $row = $(cellEl).closest('tr');
        const dtRowIndexAttr = String($row.attr('data-dt-row') || '').trim();
        if (dtRowIndexAttr && !isNaN(Number(dtRowIndexAttr))) {
          const rowData = dt.row(Number(dtRowIndexAttr)).data() as any;
          if (rowData?.applId != null) {
            applIdValue = String(rowData.applId);
          }
        }

        if (!applIdValue) {
          const applId = currentRows[checkboxIndex]?.applId;
          applIdValue = applId != null ? String(applId) : '';
        }

        $(cellEl).attr('data-applid', applIdValue);
      });
    });
  }

  private resolveCheckboxApplId(dt: DataTables.Api, checkboxEl: Element): string {
    const stampedApplId = String($(checkboxEl).attr('data-applid') || '').trim();
    if (stampedApplId) {
      return stampedApplId;
    }

    const $row = $(checkboxEl).closest('tr');
    const dtRowIndexAttr = String($row.attr('data-dt-row') || '').trim();
    if (dtRowIndexAttr && !isNaN(Number(dtRowIndexAttr))) {
      const rowData = dt.row(Number(dtRowIndexAttr)).data() as any;
      if (rowData?.applId != null) {
        return String(rowData.applId);
      }
    }

    const checkboxIndex = $(checkboxEl).closest('tbody').find('td.select-checkbox').index(checkboxEl);
    const currentRows = dt.rows({ page: 'current', order: 'current', search: 'applied' }).data().toArray() as any[];
    const fallbackRow = checkboxIndex >= 0 ? currentRows[checkboxIndex] : null;
    return fallbackRow?.applId != null ? String(fallbackRow.applId) : '';
  }

  private buildPaginationIntentAction(dt: DataTables.Api, pageNode: HTMLElement): (() => void) | null {
    const pageIndexAttr = pageNode.getAttribute('data-dt-idx');
    const label = (pageNode.textContent || '').trim().toLowerCase();
    const className = pageNode.className || '';

    const isFirst = className.includes('first') || label === 'first';
    const isLast = className.includes('last') || label === 'last';
    const isPrev = className.includes('previous') || label === 'previous';
    const isNext = className.includes('next') || label === 'next';
    const pageNum = Number(label);

    if (isFirst) return () => dt.page('first').draw('page');
    if (isLast) return () => dt.page('last').draw('page');
    if (isPrev) return () => dt.page('previous').draw('page');
    if (isNext) return () => dt.page('next').draw('page');

    if (pageIndexAttr !== null) {
      const idx = Number(pageIndexAttr);
      if (!isNaN(idx)) return () => dt.page(idx).draw('page');
    }

    if (!isNaN(pageNum)) {
      return () => dt.page(Math.max(pageNum - 1, 0)).draw('page');
    }

    return null;
  }

  onCancelUnsavedWarning(): void {
    const routeDecision = this.pendingRouteLeaveDecision;
    this.pendingRouteLeaveDecision = null;
    this.pendingGuardedAction = null;
    this.pendingGuardCancelAction?.();
    this.pendingGuardCancelAction = null;
    this.unsavedWarningModalRef?.dismiss();
    this.unsavedWarningModalRef = null;
    routeDecision?.(false);
  }

  onConfirmUnsavedWarning(): void {
    const routeDecision = this.pendingRouteLeaveDecision;
    this.pendingRouteLeaveDecision = null;
    const action = this.pendingGuardedAction;
    this.pendingGuardedAction = null;
    this.pendingGuardCancelAction = null;
    this.unsavedWarningModalRef?.close();
    this.unsavedWarningModalRef = null;
    this.discardUnsavedDetailEdits();
    action?.();
    routeDecision?.(true);
  }

  canDeactivate(): boolean | Observable<boolean> {
    if (this.consumeChildLeavePromptSuppression()) {
      return true;
    }

    if (!this.hasUnsavedDetailEdits()) {
      return true;
    }

    if (this.unsavedWarningModalRef) {
      return false;
    }

    return new Observable<boolean>((observer) => {
      this.pendingRouteLeaveDecision = (allow: boolean) => {
        observer.next(allow);
        observer.complete();
      };
      this.blurActiveElement();
      this.unsavedWarningModalRef = this.modalService.open(this.unsavedChangesWarningModalRef, { centered: true });
    });
  }

  onDocCountClick(doc: string): void {
    this.executeWithUnsavedGuard(() => {
      this.filteredDoc = this.filteredDoc === doc ? null : doc;
      this.throttle.reset();
      this.dtElement?.dtInstance?.then(dt => dt.ajax.reload());
    });
  }

  onBackToListClick(): void {
    this.executeWithUnsavedGuard(() => this.router.navigate([this.backRoute]));
  }

  onSendGrantsInDraftClick(): void {
    this.executeWithUnsavedGuard(() => this.onSendGrantsInDraft());
  }

  get hasDocReviewGrants(): boolean {
    return this.cachedGrants.some(grant => {
      const reviewStatusCode = String(grant.reviewStatusCode || '').trim().toUpperCase();
      return reviewStatusCode
        ? reviewStatusCode === 'DOCREVIEW'
        : this.normalizeGrantReviewStatus(grant.reviewStatus) === 'DOC Review';
    });
  }

  get hasSendByDocEligibleGrants(): boolean {
    return this.cachedGrants.some(grant => this.isSendByDocEligibleGrant(grant));
  }

  private isDocOnlyUser(): boolean {
    return this.docFundingListCor
      && !this.isOEFIACerifier
      && !this.isFinancialAnalyst
      && !this.isNciDirector;
  }

  isDocStageReadOnly(grant: FundingSubmissionListGrantDto | any): boolean {
    if (!this.isDocOnlyUser()) {
      return false;
    }

    const reviewStatusCode = String(grant?.reviewStatusCode || '').trim().toUpperCase();
    if (reviewStatusCode) {
      return reviewStatusCode === 'OEFIAREVIEW' || reviewStatusCode === 'DIRECTORREVIEW';
    }

    const status = this.normalizeGrantReviewStatus(grant?.reviewStatus);
    return status === 'OEFIA Review' || status === 'NCI Director Review';
  }

  get canAddGrantsToList(): boolean {
    if (!this.isDocOnlyUser() || !this.cachedGrants.length) {
      return true;
    }

    return this.cachedGrants.some(grant => {
      const reviewStatusCode = String(grant.reviewStatusCode || '').trim().toUpperCase();
      if (reviewStatusCode) {
        return reviewStatusCode === 'DRAFT' || reviewStatusCode === 'DOCREVIEW';
      }
      const reviewStatus = String(grant.reviewStatus || '').trim();
      if (!reviewStatus) {
        return false;
      }
      const status = this.normalizeGrantReviewStatus(reviewStatus);
      return status === 'Draft' || status === 'DOC Review';
    });
  }

  get canRemoveSelectedGrants(): boolean {
    return this.selectedRows.size > 0
      && !this.priorityCoordinator.hasPending(this.listId)
      && (!this.isDocOnlyUser() || !Array.from(this.selectedRows.values()).some(grant => this.isDocStageReadOnly(grant)));
  }

  onSendGrantsToOefiaClick(): void {
    this.executeWithUnsavedGuard(() => {
      this.blurActiveElement();
      this.sendGrantsToOefiaModalRef = this.modalService.open(this.sendGrantsToOefiaModalTemplate, { centered: true });
    });
  }

  onCancelSendGrantsToOefia(): void {
    this.sendGrantsToOefiaModalRef?.dismiss();
  }

  onConfirmSendGrantsToOefia(): void {
    if (this.isSendGrantsToOefiaInProgress) {
      return;
    }

    this.isSendGrantsToOefiaInProgress = true;
    this.sendGrantsToOefiaSuccess = false;
    this.sendGrantsToOefiaErrorMessage = '';
    this.sendGrantsToOefiaModalRef?.close();

    this.fundingSubmissionsService.sendListToOefiaForReview(this.listId).pipe(
      finalize(() => {
        this.isSendGrantsToOefiaInProgress = false;
      })
    ).subscribe({
      next: () => {
        this.sendGrantsToOefiaSuccess = true;
        this.cdr.detectChanges();
        this.loadListMeta();
      },
      error: (err) => {
        this.logger.error('Send grants to OEFIA failed', err);
        this.sendGrantsToOefiaSuccess = false;
        this.sendGrantsToOefiaErrorMessage = unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
      }
    });
  }

  onSendGrantsByDocClick(): void {
    this.executeWithUnsavedGuard(() => this.onSendGrantsByDoc());
  }
  private onSendGrantsInDraft(): void {
    this.sendGrantsFlow = 'docs';
    this.sendGrantsModalTitle = 'Send Grants to DOCs';
    this.sendGrantsModalDescription = 'Clicking yes will send all grants currently in Draft status to the appropriate Division Offices and Centers (DOCs) for Review.';
    this.sendGrantsModalQuestion = 'Are you sure you want to Continue?';
    this.blurActiveElement();
    this.sendGrantsInDraftModalRef = this.modalService.open(this.sendGrantsInDraftWarningModalRef, { centered: true });
  }

  private onSendGrantsByDoc(): void {
    const byDoc = new Map<string, { count: number; docNonIds: Set<number> }>();
    for (const grant of this.cachedGrants || []) {
      if (!this.isSendByDocEligibleGrant(grant)) {
        continue;
      }

      const doc = String(grant?.doc || '').trim();
      if (!doc) {
        continue;
      }

      const existing = byDoc.get(doc) || { count: 0, docNonIds: new Set<number>() };
      existing.count += 1;

      const docNonId = Number(grant?.docNonId);
      if (Number.isFinite(docNonId) && docNonId > 0) {
        existing.docNonIds.add(docNonId);
      }

      byDoc.set(doc, existing);
    }

    this.sendByDocDocs = Array.from(byDoc.entries())
      .map(([doc, value]) => ({
        doc,
        count: value.count,
        selected: true,
        docNonIds: Array.from(value.docNonIds.values())
      }))
      .sort((a, b) => a.doc.localeCompare(b.doc));

    this.blurActiveElement();
    this.sendGrantsByDocModalRef = this.modalService.open(this.sendGrantsByDocWarningModalRef, { centered: true, size: 'lg' });
  }

  private isSendByDocEligibleGrant(grant: FundingSubmissionListGrantDto | any): boolean {
    return this.actualDocStatusCodes.get(grant?.docNonId) === 'OEFIAREVIEW'
      && this.isGrantInOefiaReview(grant) && this.isGrantDocDecisionPay(grant);
  }

  private isGrantInOefiaReview(grant: FundingSubmissionListGrantDto | any): boolean {
    const reviewStatusCode = String(grant?.reviewStatusCode || '').trim().toUpperCase();
    if (reviewStatusCode) {
      return reviewStatusCode === 'OEFIAREVIEW';
    }

    return this.normalizeGrantReviewStatus(grant?.reviewStatus) === 'OEFIA Review';
  }

  private isGrantDocDecisionPay(grant: FundingSubmissionListGrantDto | any): boolean {
    const rawDecision = String(grant?.docDecision || '').trim();
    if (!rawDecision) {
      return false;
    }

    if (rawDecision.toUpperCase() === 'PAY') {
      return true;
    }

    const displayDecision = String(this.resolveDocDecisionDisplay(rawDecision) || '').trim().toUpperCase();
    return displayDecision === 'PAY';
  }

  onCancelSendGrantsInDraft(): void {
    this.sendGrantsInDraftModalRef?.dismiss();
  }

  onCancelSendGrantsByDoc(): void {
    this.sendGrantsByDocModalRef?.dismiss();
  }

  onToggleSendByDoc(docCode: string): void {
    const target = this.sendByDocDocs.find(doc => doc.doc === docCode);
    if (!target) {
      return;
    }
    target.selected = !target.selected;
  }

  get hasSelectedSendByDoc(): boolean {
    return this.sendByDocDocs.some(doc => doc.selected);
  }

  onConfirmSendGrantsByDoc(): void {
    if (this.isSendGrantsInDraftInProgress || !this.hasSelectedSendByDoc) {
      return;
    }

    const selectedDocNonIds = Array.from(new Set(
      this.sendByDocDocs
        .filter(doc => doc.selected)
        .flatMap(doc => doc.docNonIds)
        .filter(docNonId => Number.isFinite(docNonId) && docNonId > 0)
    ));

    if (!selectedDocNonIds.length) {
      this.sendGrantsToDocsSuccessMessage = '';
      this.sendGrantsToDocsErrorMessage = 'Unable to send selected DOC grants to NCI Director right now. Please try again.';
      return;
    }

    const request: FundingSubmissionSendToNciDirectorRequestDto = {
      docNonIds: selectedDocNonIds
    };

    this.sendGrantsFlow = 'byDoc';
    this.isSendGrantsInDraftInProgress = true;
    this.sendGrantsToDocsSuccessMessage = '';
    this.sendGrantsToDocsErrorMessage = '';
    this.sendGrantsByDocModalRef?.close();
    this.fundingSubmissionsService.sendListToNciDirectorForReview(request, this.listId).pipe(
      finalize(() => {
        this.isSendGrantsInDraftInProgress = false;
      })
    ).subscribe({
      next: () => {
        this.docStatusColumns = this.buildDocStatusColumns(this.cachedGrants);
        this.sendGrantsToDocsSuccessMessage = 'Success! The selected grants have been sent to the NCI Director for review.';
        this.cdr.detectChanges();
        this.loadListMeta();
      },
      error: (err) => {
        this.logger.error('Send grants by DOC failed', err);
        this.sendGrantsToDocsErrorMessage = unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
      }
    });
  }

  onConfirmSendGrantsInDraft(): void {
    if (this.isSendGrantsInDraftInProgress) {
      return;
    }

    this.isSendGrantsInDraftInProgress = true;
    this.sendGrantsToDocsSuccessMessage = '';
    this.sendGrantsToDocsErrorMessage = '';
    this.sendGrantsInDraftModalRef?.close();

    this.fundingSubmissionsService.sendListToDocsForReview(this.listId).pipe(
      finalize(() => {
        this.isSendGrantsInDraftInProgress = false;
      })
    ).subscribe({
      next: () => {
        // Reflect the transition immediately in the UI, then rehydrate from server.
        this.docStatusColumns = this.buildDocStatusColumns(this.cachedGrants);
        this.sendGrantsToDocsSuccessMessage = this.sendGrantsFlow === 'byDoc'
          ? 'Success! The selected grants have been sent to the NCI Director for review.'
          : 'Success! The list has been sent to the assigned DOC contacts for review.';
        this.cdr.detectChanges();
        this.loadListMeta();
      },
      error: (err) => {
        this.logger.error('Send list to DOCs for review failed', err);
        this.sendGrantsToDocsErrorMessage = unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
      }
    });
  }

  onBulkEditClick(): void {
    if (!this.validateBulkEditSelection()) {
      return;
    }
    this.executeWithUnsavedGuard(() => this.onBulkEdit());
  }

  onAddGrantsToListClick(): void {
    this.executeWithUnsavedGuard(() => this.onAddGrantsToList());
  }

  onRemoveSelectedClick(): void {
    this.executeWithUnsavedGuard(() => this.onRemoveSelected());
  }

  onResetTableClick(): void {
    this.executeWithUnsavedGuard(() => this.resetTable());
  }

  resetTable(): void {
    this.filteredDoc = null;
    this.selectedRows.clear();
    this.cachedGrants.forEach((g: any) => g.selected = false);
    this.detailComponentsByApplId.forEach((compRef) => compRef?.destroy?.());
    this.detailComponentsByApplId.clear();
    this.throttle.reset();
    this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
      dt.rows().every(function() {
        if (this.child && this.child.isShown()) {
          this.child.hide();
        }
      });
      const $body = $(dt.table(0).body());
      $body.find('tr.shown').removeClass('shown');
      $body.find('.toggle-details i').removeClass('fa-minus-circle').addClass('fa-plus-circle');
      dt.order([ [5, 'asc'],[19, 'asc']]).search('').columns().search('').page.len(100);
      dt.ajax.reload();
    });
  }

  onRemoveSelected(): void {
    if (!this.canRemoveSelectedGrants) return;
    this.blurActiveElement();
    this.setBlockedGrantNumbers([]);
    this.removeGrantsErrorMessage = '';
    this.removeModalRef = this.modalService.open(this.removeGrantsWarningModalRef, { centered: true });
  }

  onCancelRemove(): void {
    this.removeGrantsErrorMessage = '';
    this.removeModalRef?.dismiss();
  }

  onConfirmRemove(): void {
    const applIds = Array.from(this.selectedRows.keys());
    const listId = this.listId;
    if (!this.priorityCoordinator.beginRemoval(listId)) return;
    const previousApplIds = new Set(this.cachedGrants.map(grant => grant.applId));
    const unknownRemoval: RemovalReadback = {
      listId, requestedApplIds: new Set(applIds), blockedApplIds: new Set(), previousApplIds, grantsRemoved: null
    };
    const handleUnknownRemoval = (error: unknown): void => {
      this.logger.error('Remove grants outcome is unknown', error, { listId });
      this.removalReadback = unknownRemoval;
      this.removalOutcomeUnknown = true;
      this.unknownRemovalConfirmed = false;
      this.removeGrantsErrorMessage = '';
      this.removeModalRef?.close();
      this.cdr.markForCheck();
    };
    this.removalWriteSubscription = this.fundingErrorScope.handleLocally(
      this.fundingSubmissionsService.removeGrantsFromList(listId, applIds)
    ).pipe(defaultIfEmpty(null), take(1)).subscribe({
      next: (result) => {
        if (this.listId !== listId) {
          this.priorityCoordinator.finishRemoval(listId);
          return;
        }
        if (!result || !Number.isInteger(result.grantsRemoved)
          || result.grantsRemoved < 0 || result.grantsRemoved > applIds.length) {
          handleUnknownRemoval(new Error('The removal did not return a valid result.'));
          return;
        }
        const grantsRemoved = result.grantsRemoved;
        const blockedNumbers = new Set(result?.blockedGrantNumbers ?? []);
        const blockedApplIds = new Set([...this.selectedRows.entries()]
          .filter(([, grant]) => blockedNumbers.has(grant.grantNumber))
          .map(([applId]) => applId));
        this.removeGrantsErrorMessage = '';
        this.saveSuccessMessage = grantsRemoved > 0
          ? 'Success! The selected grant(s) have been removed from this list.' : '';
        this.originalAmendmentConflictMessages = [];
        this.advancedDocStageRejectionMessages = [];
        this.setBlockedGrantNumbers(result?.blockedGrantNumbers ?? []);
        this.selectedRows.clear();
        this.removeModalRef?.close();
        if (grantsRemoved === 0) {
          this.deferredListMetaRefresh = false;
          this.priorityCoordinator.finishRemoval(listId);
          this.loadListMeta();
          return;
        }
        this.removalReadback = {
          listId, requestedApplIds: new Set(applIds), blockedApplIds, previousApplIds, grantsRemoved
        };
        this.loadListMeta(true);
      },
      error: (err) => {
        this.logger.error('Remove grants from list failed', err);
        if (isDefiniteFundingWriteRejection(err)) {
          this.priorityCoordinator.finishRemoval(listId);
          this.removeGrantsErrorMessage = this.getRemoveGrantsError(err);
          return;
        }
        handleUnknownRemoval(err);
      }
    });
  }

  private getRemoveGrantsError(error: any): string {
    if (error?.status === 409) {
      return this.getRemoveGrantsConflictError(error);
    }
    if (typeof error?.error === 'string' && error.error.trim()) {
      return error.error;
    }
    return error?.error?.errorMessage
      || error?.error?.message
      || error?.message
      || unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
  }

  private getRemoveGrantsConflictError(error: any): string {
    const additionalData = error?.error?.additionalData;
    const reasonCode = additionalData?.reasonCode;
    const isLocked = reasonCode === 'GRANT_LOCKED';
    const isDocStageReadOnly = reasonCode === 'DOC_STAGE_READ_ONLY';
    if ((!isLocked && !isDocStageReadOnly) || !Array.isArray(additionalData?.grants)) {
      return 'The selected grants could not be removed because their status changed. Refresh and try again.';
    }

    const serverMessage = error?.error?.errorMessage;
    if (typeof serverMessage !== 'string' || !serverMessage.trim()) {
      return 'The selected grants could not be removed because their status changed. Refresh and try again.';
    }

    const grants = additionalData.grants;
    const grantNumbers: string[] = [];
    for (const grant of grants) {
      if (!grant || typeof grant.grantNumber !== 'string' || !grant.grantNumber.trim()) {
        return 'The selected grants could not be removed because their status changed. Refresh and try again.';
      }
      if (isDocStageReadOnly && !['OEFIAREVIEW', 'DIRECTORREVIEW'].includes(grant.reviewStatusCode)) {
        return 'The selected grants could not be removed because their status changed. Refresh and try again.';
      }
      grantNumbers.push(grant.grantNumber.trim());
    }

    return grantNumbers.length > 0
      ? `${serverMessage.trim()} Affected grants: ${grantNumbers.join(', ')}.`
      : serverMessage.trim();
  }

  onBulkEdit(): void {
    if (!this.validateBulkEditSelection()) {
      return;
    }
    const grants = Array.from(this.selectedRows.values());
    const queryParams = this.fromRoute ? { from: this.fromRoute } : undefined;
    history.replaceState({
      ...history.state,
      selectionListId: this.listId,
      selectedApplIds: Array.from(this.selectedRows.keys())
    }, document.title);
    this.router.navigate(['/funding-submissions/bulk-edit'], {
      queryParams,
      state: { grants, listId: this.listId, selectionDate: this.selectionDate, from: this.fromRoute }
    });
  }

  get canBulkEditByStatus(): boolean {
    return this.getIneligibleBulkEditGrants().length === 0;
  }

  get canBulkEdit(): boolean {
    return this.selectedRows.size > 0;
  }

  get bulkEditTooltipMessage(): string {
    return 'Select at least one grant to bulk edit.';
  }

  private getIneligibleBulkEditGrants(): FundingSubmissionListGrantDto[] {
    return Array.from(this.selectedRows.values())
      .map(selected => this.cachedGrants.find(grant => Number(grant.applId) === Number(selected.applId)) || selected)
      .filter(grant => {
        if (this.isNciDirector) return !!grant.lockedDate;
        if (this.isOEFIACerifier) return !!String(grant.nciDecision || '').trim();
        if (!this.isDocOnlyUser()) return false;
        const statusCode = String(grant.reviewStatusCode || '').trim().toUpperCase();
        return statusCode
          ? statusCode !== 'DOCREVIEW'
          : this.normalizeGrantReviewStatus(grant.reviewStatus) !== 'DOC Review';
      });
  }

  private validateBulkEditSelection(): boolean {
    const ineligibleGrants = this.getIneligibleBulkEditGrants();
    this.bulkEditErrorMessage = ineligibleGrants.length
      ? `The following grant application(s) ${ineligibleGrants.map(grant => grant.grantNumber).join(', ')} are not eligible for bulk edit. Please remove these grants from your selection and click the "Bulk Edit" button again.`
      : '';
    return this.selectedRows.size > 0 && ineligibleGrants.length === 0;
  }

  onAddGrantsToList(): void {
    if (!this.canAddGrantsToList) {
      return;
    }
    this.router.navigate(['/funding-submissions/create']);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.priorityRenderVersion++;
    this.cancelListMeta();
    if (this.removalWriteSubscription && !this.removalWriteSubscription.closed) {
      this.removalWriteSubscription.unsubscribe();
    }
    if (this.pendingRealignFrame !== null) {
      window.cancelAnimationFrame(this.pendingRealignFrame);
      this.pendingRealignFrame = null;
    }
    this.unbindHorizontalDragScroll();
    if (this.globalAnchorGuardCaptureHandler) {
      document.removeEventListener('click', this.globalAnchorGuardCaptureHandler, true);
      this.globalAnchorGuardCaptureHandler = null;
    }
    if (this.tableGuardContainerEl && this.tableGuardCaptureHandler) {
      this.tableGuardContainerEl.removeEventListener('click', this.tableGuardCaptureHandler, true);
      this.tableGuardContainerEl = null;
      this.tableGuardCaptureHandler = null;
    }
    this.unsavedWarningModalRef?.close();
    this.removeModalRef?.close();
    this.sendGrantsInDraftModalRef?.close();
    this.sendGrantsByDocModalRef?.close();
    this.detailComponentsByApplId.forEach((compRef) => compRef?.destroy?.());
    this.detailComponentsByApplId.clear();
    if (this.dtTrigger && !this.dtTrigger.closed) {
      this.dtTrigger.unsubscribe();
    }
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.realignDataTableColumns();
  }

  private realignDataTableColumns(): void {
    if (this.pendingRealignFrame !== null) {
      window.cancelAnimationFrame(this.pendingRealignFrame);
    }

    this.pendingRealignFrame = window.requestAnimationFrame(() => {
      this.pendingRealignFrame = null;
      this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
        dt.columns.adjust();
        const fixedColumnsApi = (dt as any).fixedColumns?.();
        if (fixedColumnsApi?.relayout) {
          fixedColumnsApi.relayout();
        }
      });
    });
  }

  private bindHorizontalDragScroll(dt: DataTables.Api): void {
    const container = dt.table(0).container() as HTMLElement | null;
    const nextScrollBody = container?.querySelector('.dataTables_scrollBody') as HTMLElement | null;
    const nextDragContainer = container as HTMLElement | null;
    if (!nextScrollBody || !nextDragContainer) return;
    if (this.dragScrollBodyEl === nextScrollBody && this.dragScrollContainerEl === nextDragContainer) return;

    this.unbindHorizontalDragScroll();
    this.dragScrollContainerEl = nextDragContainer;
    this.dragScrollBodyEl = nextScrollBody;
    this.dragScrollBodyEl.classList.add('drag-scroll-enabled');
    this.dragScrollContainerEl.addEventListener('pointerdown', this.onHorizontalDragPointerDown);
    this.dragScrollContainerEl.addEventListener('pointermove', this.onHorizontalDragPointerMove);
    this.dragScrollContainerEl.addEventListener('pointerup', this.onHorizontalDragPointerEnd);
    this.dragScrollContainerEl.addEventListener('pointercancel', this.onHorizontalDragPointerEnd);
    this.dragScrollContainerEl.addEventListener('lostpointercapture', this.onHorizontalDragPointerEnd);
  }

  private unbindHorizontalDragScroll(): void {
    if (!this.dragScrollBodyEl && !this.dragScrollContainerEl) return;

    this.dragScrollBodyEl?.classList.remove('dragging');
    this.dragScrollBodyEl?.classList.remove('drag-scroll-enabled');
    this.dragScrollContainerEl?.removeEventListener('pointerdown', this.onHorizontalDragPointerDown);
    this.dragScrollContainerEl?.removeEventListener('pointermove', this.onHorizontalDragPointerMove);
    this.dragScrollContainerEl?.removeEventListener('pointerup', this.onHorizontalDragPointerEnd);
    this.dragScrollContainerEl?.removeEventListener('pointercancel', this.onHorizontalDragPointerEnd);
    this.dragScrollContainerEl?.removeEventListener('lostpointercapture', this.onHorizontalDragPointerEnd);

    this.dragScrollContainerEl = null;
    this.dragScrollBodyEl = null;
    this.dragPointerId = null;
  }

   exportGrantListResults() {
    this.logger.debug('Exporting grant list results');
    this.loaderService.show();

    const dtInstance = this.dtElement?.dtInstance;
    if (!dtInstance) {
      this.logger.error('Grant list export failed: DataTables instance is not available');
      this.loaderService.hide();
      return;
    }

    dtInstance.then(
      (dt: DataTables.Api) => {
        // FS-2107: submit every row in the List View's current sort order (all rows, not just the
        // current page, selected rows, or DataTables-search-filtered rows). The backend treats this
        // sequence as an advisory ordering signal for the 28-column spreadsheet.
        const rows: any[] = dt.rows({ order: 'current', search: 'none' }).data().toArray();
        const orderedApplIds: number[] = rows
          .map(row => row?.applId)
          .filter((applId): applId is number => applId !== null && applId !== undefined);

        const body: FundingSubmissionListGrantExportRequestDto & {
          nciTab?: NciTabId;
          docAbbreviation?: string;
        } = { orderedApplIds };
        if (this.isNciDirector) {
          body.nciTab = this.selectedNciTab;
          if (this.filteredDoc !== null) {
            body.docAbbreviation = this.filteredDoc;
          }
        }

        this.http
          .post(`/i2efsws/api/v1/funding-submissions/lists/${this.listId}/grants/export`, body, { responseType: 'arraybuffer' })
          .subscribe({
            next: (response) => {
              this.loaderService.hide();
              const blob = new Blob([response], { type: 'application/vnd.ms-excel' });
              const url = window.URL.createObjectURL(blob);
              const anchor = document.createElement('a');
              anchor.download = 'funding_submissions_lists_result_all.xls';
              anchor.href = url;
              anchor.click();
            },
            error: (error) => {
              this.loaderService.hide();
              this.logger.error('Grant list export failed', error);
            }
          });
      },
      (error) => {
        this.logger.error('Grant list export failed: unable to resolve DataTables instance', error);
        this.loaderService.hide();
      }
    );
  }
}
