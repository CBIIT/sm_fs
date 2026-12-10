import { AfterViewInit, ChangeDetectorRef, Component, EnvironmentInjector, HostListener, OnDestroy, OnInit, TemplateRef, ViewChild, createComponent } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { Router } from '@angular/router';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';
import { Subject, Subscription } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { DataTableDirective } from 'angular-datatables';
import { DropdownOption } from '../../shared/dropdown-option';
import { AppPropertiesService, LoaderService } from '@cbiit/i2ecui-lib';
import { AppUserSessionService } from '../../service/app-user-session.service';
import { roleNames } from '../../service/role-names';
import { unexpectedErrorMessage } from '../doc-pay-defaults';
import {
  FundingSubmissionListGrantDto,
  FundingSubmissionNciDecisionRequestDto,
  FundingSubmissionsService,
  Item as NciDecisionItem
} from '@cbiit/i2efsws-lib';
import { GrantDetailComponent } from '../search-lists/grant-detail/grant-detail.component';
import { FoaCellRendererComponent } from '../../table-cell-renderers/foa-cell-renderer/foa-cell-renderer.component';
import { FullGrantNumberCellRendererComponent } from '../../table-cell-renderers/full-grant-number-renderer/full-grant-number-cell-renderer.component';
import { NciDecisionCellRendererComponent } from '../../table-cell-renderers/nci-decision-cell-renderer/nci-decision-cell-renderer.component';
import { MAX_GRANT_NUMBER_COUNT, parseGrantNumbers } from '../../shared/grant-number-search-mode/grant-number-parser';
import { formatNciDecision } from '../../utils/funding-submission-format';

declare var $: any;

type NciTabId = 'all' | 'pending' | 'approved' | 'hold' | 'rejected' | 'recusals';

interface ProcessOption {
  label: 'Approve' | 'On Hold' | 'Reject';
  value: 'Approve' | 'Hold' | 'Rejected';
}

interface DocSummary {
  doc: string;
  recommendedTotal: number;
}

// Mirrors the server-side lock eligibility predicate (FS-2343); the backend remains the authority.
const LOCKABLE_NCI_DECISIONS = new Set(['APPROVE', 'REJECTED', 'DECLINE']);
const LOCKABLE_DOC_DECISION = 'PAY';

@Component({
  selector: 'app-funding-lists',
  templateUrl: './funding-lists.component.html',
  styleUrls: ['./funding-lists.component.css']
})
export class FundingListsComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild(DataTableDirective, { static: false }) dtElement: DataTableDirective;
  @ViewChild('fullGrantNumberRenderer') fullGrantNumberRenderer: TemplateRef<FullGrantNumberCellRendererComponent>;
  @ViewChild('foaCellRender') foaCellRender: TemplateRef<FoaCellRendererComponent>;
  @ViewChild('nciDecisionRenderer') nciDecisionRenderer: TemplateRef<NciDecisionCellRendererComponent>;
  @ViewChild('confirmDecisionsWarningModal') private confirmDecisionsWarningModalRef: TemplateRef<any>;
  @ViewChild('grantDecisionModal') private grantDecisionModalTemplateRef: TemplateRef<any>;

  pageTitle = '';
  listId = 0;
  status = '';
  listStatus = '';
  loadErrorMessage = '';
  totalNumberOfGrants = 0;
  docRecommendedTotal = 0;
  decisionSuccessMessage = '';
  lockErrorMessage = '';
  bulkEditErrorMessage = '';
  isLockingDecisions = false;

  grantViewerUrl = '';
  eGrantsUrl = '';
  i2eURL = '';

  selectedTab: NciTabId = 'all';
  selectedDoc = '';
  grantNumbers = '';
  grantNumbersInteracted = false;
  selectedViewDoc: string = null;
  selectedRows = new Map<number, FundingSubmissionListGrantDto>();

  viewDocOptions: DropdownOption[] = [
    { id: 'AB', text: 'Abstract(s)' },
    { id: 'SS', text: 'Summary Statement(s)' },
    { id: 'both', text: 'Abstract(s) and Summary Statement(s)' },
    { id: 'JST', text: 'Justification(s)' }
  ];

  readonly tabs: { id: NciTabId; label: string }[] = [
    { id: 'all', label: 'All Grants' },
    { id: 'pending', label: 'Pending Review' },
    { id: 'approved', label: 'Approved' },
    { id: 'hold', label: 'On Hold' },
    { id: 'rejected', label: 'Rejected' },
    { id: 'recusals', label: 'Recusals' }
  ];

  get selectedTabLabel(): string {
    const selected = this.tabs.find(tab => tab.id === this.selectedTab);
    return selected?.label || 'Pending Review';
  }

  get isOgaLeadershipView(): boolean {
    return this.userSessionService.hasRole(roleNames.GM_LEADERSHIP)
      && !this.userSessionService.hasRole(roleNames.NCI_DIRECTOR)
      && !this.userSessionService.hasRole(roleNames.OEFIA_CERTIFIER)
      && !this.userSessionService.hasRole(roleNames.FINANCIAL_ANALYST)
      && !this.userSessionService.hasRole(roleNames.DOC_FUNDING_LIST_COR);
  }

  grants: FundingSubmissionListGrantDto[] = [];
  docRecommendedTotals: { [doc: string]: number } = {};

  dtOptions: any = {};
  dtTrigger: Subject<any> = new Subject<any>();
  private confirmDecisionsModalRef: NgbModalRef;
  private grantDecisionModalRef: NgbModalRef;
  private pendingDecision: ProcessOption['value'] | null = null;
  private pendingDecisionGrant: FundingSubmissionListGrantDto | null = null;
  private pendingDecisionGrantNumber = '';
  private decisionRefreshSubscription: Subscription;
  private appliedGrantNumbers: Set<string> | null = null;
  private appliedDoc = '';
  pendingDecisionNote = '';
  pendingDecisionValidationMessage = '';

  private detailComponentsByApplId = new Map<number, any>();
  private dragScrollContainerEl: HTMLElement | null = null;
  private dragScrollBodyEl: HTMLElement | null = null;
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartScrollLeft = 0;
  private readonly processMenuOutsideClickNamespace = 'click.fundingListsProcessMenuOutside';
  private readonly dragScrollIgnoreSelector = 'a, button, input, select, textarea, label, thead, th, .dataTables_paginate, .dataTables_paginate *, .dt-paging-button, .select-checkbox, .toggle-details, .process-toggle, .process-option, ng-select, .ng-select-container, .ng-value-container, .ng-arrow-wrapper, .ng-dropdown-panel, .ng-option';

  private readonly onHorizontalDragPointerDown = (event: PointerEvent): void => {
    if (!this.dragScrollBodyEl || !this.dragScrollContainerEl) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const target = event.target as HTMLElement | null;
    if (target?.closest(this.dragScrollIgnoreSelector)) {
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
    private cdr: ChangeDetectorRef,
    private route: ActivatedRoute,
    private router: Router,
    private http: HttpClient,
    private logger: NGXLogger,
    private environmentInjector: EnvironmentInjector,
    private propertiesService: AppPropertiesService,
    private loaderService: LoaderService,
    private fundingSubmissionsService: FundingSubmissionsService,
    private modalService: NgbModal,
    private userSessionService: AppUserSessionService
  ) {}

  ngOnInit(): void {
    this.grantViewerUrl = this.propertiesService.getProperty('GRANT_VIEWER_URL');
    this.eGrantsUrl = this.propertiesService.getProperty('EGRANTS_URL');
    this.i2eURL = (this.propertiesService.getProperty('I2EWEB_URL') || '').trim();

    this.route.queryParams.subscribe(params => {
      const routeListId = Number(params['listId']);
      if (!Number.isNaN(routeListId) && routeListId > 0) {
        if (this.listId !== routeListId) {
          this.clearGrantNumberFilterState();
          this.clearSelections();
        }
        this.listId = routeListId;
      }

      this.pageTitle = params['selectionDate'] || this.pageTitle;

      if (this.listId > 0) {
        this.loadErrorMessage = '';
        this.loadListMeta();
      } else {
        this.loadErrorMessage = 'Missing list id. Unable to load funding list.';
        this.clearListData();
      }
    });
  }

  ngAfterViewInit(): void {
    this.dtOptions = {
      pagingType: 'full_numbers',
      pageLength: 100,
      processing: false,
      serverSide: false,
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
      ajax: (_params: any, callback: any) => {
        const data = this.filteredGrants;
        callback({
          data,
          recordsTotal: data.length,
          recordsFiltered: data.length
        });
      },
      columns: [
        {
          title: '',
          data: 'applId',
          orderable: false,
          width: '30px',
          className: 'all select-checkbox',
          defaultContent: '',
          render: () => ''
        },//0
        {
          title: 'DOC',
          data: 'doc',
          width: '50px',
          defaultContent: ''
        },//1
        {
          title: 'PI',
          data: 'piName',
          width: '130px',
          defaultContent: '',
          render: (data: string, _t: any, row: any) => {
            if (!data) return '';
            const subject = this.getPiMailSubject(row);
            return `<a href="mailto:${row.piEmail}?subject=${encodeURIComponent(subject)}">${data}</a>`;
          }
        },//2
        {
          title: 'Grant Number',
          data: 'grantNumber',
          width: '140px',
          ngTemplateRef: { ref: this.fullGrantNumberRenderer },
          className: 'all'
        },//3
        {
          title: 'Institution',
          data: 'institution',
          width: '150px',
          defaultContent: ''
        },//4
        {
          title: 'Project Title',
          data: 'projectTitle',
          width: '180px',
          defaultContent: ''
        },//5
        {
          title: 'Abs',
          data: 'abstractAvailable',
          width: '40px',
          defaultContent: '',
          render: (data: boolean, _t: any, row: any) =>
            data ? `<span>Y</span>` : ''
        },//6
        {
          title: 'SS',
          data: 'summaryStatementAvailable',
          width: '40px',
          defaultContent: '',
          render: (data: boolean, _t: any, row: any) =>
            data ? `<span>Y</span>` : ''
        },//7
        {
          title: 'Justification',
          data: 'justificationAvailable',
          width: '90px',
          defaultContent: '',
          render: (data: boolean, _t: any, row: any) =>
            data ? `<span>Y</span>` : ''
        },//8
        {
          title: 'Review status',
          data: 'reviewStatus',
          width: '100px',
          defaultContent: '',
          render: (data: string | null | undefined, type: string, row: FundingSubmissionListGrantDto): string | null | undefined => {
            if (type === 'display') {
              const statusText = FundingListsComponent.escapeReviewStatusHtml(data || '');
              const dateText = FundingListsComponent.formatReviewStatusDate(row?.reviewStatusDate);
              if (!statusText) {
                return '';
              }
              if (!dateText) {
                return `<div>${statusText}</div>`;
              }
              return `<div>${statusText}</div><div class="text-muted">${FundingListsComponent.escapeReviewStatusHtml(dateText)}</div>`;
            }
            if (type === 'export') {
              return FundingListsComponent.formatReviewStatusWithDate(data, row?.reviewStatusDate);
            }
            if (type === 'filter') {
              return FundingListsComponent.formatReviewStatusWithDate(data, row?.reviewStatusDate);
            }
            return data;
          }
        },//9
        {
          title: 'ESI',
          data: 'esiFlag',
          width: '50px',
          defaultContent: '',
          render: (data: boolean) => data === true ? 'Yes' : data === false ? 'No' : ''
        },//10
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
            if (type === 'filter' || type === 'export') {
              return formatNciDecision(row);
            }
            return data;
          }
        },//11
        {
          title: 'DOC Decision',
          data: 'docDecision',
          width: '90px',
          defaultContent: ''
        },//12
        {
          title: 'DOC Priority',
          data: 'docPriority',
          width: '90px',
          defaultContent: ''
        },//13
        {
          title: 'DOC/NCI Sel',
          data: 'docNciSelectionName',
          width: '100px',
          defaultContent: '',
          render: (_data: string, _t: any, row: FundingSubmissionListGrantDto) => this.getDocNciSelectionDisplay(row)
        },//14
        {
          title: 'Annual or MYF',
          data: 'annualOrMyfName',
          width: '90px',
          defaultContent: '',
          render: (_data: string, _t: any, row: FundingSubmissionListGrantDto) => this.getAnnualOrMyfDisplay(row)
        },//15
        {
          title: 'Recused',
          data: 'recusedFlag',
          width: '70px',
          defaultContent: '',
          render: (data: boolean) => data ? 'Y' : ''
        },//16
        {
          title: 'Action',
          data: null,
          orderable: false,
          width: '120px',
          className: 'all',
          render: (_data: any, _type: any, row: FundingSubmissionListGrantDto) => {
            const applId = Number(row?.applId);
            const expandedIcon = this.detailComponentsByApplId.has(applId) ? 'fa-minus-circle' : 'fa-plus-circle';
            const detailsButtonHtml = `
                <button class="btn btn-link p-0 toggle-details d-block mx-auto mb-1" title="Details" data-appl-id="${applId}">
                  <i class="far ${expandedIcon} fa-lg"></i>
                </button>`;
            if (this.isOgaLeadershipView) {
              return `<div class="d-flex flex-column align-items-center gap-1 action-cell-wrap">${detailsButtonHtml}</div>`;
            }
            const isLocked = this.isGrantLocked(row);
            const options = isLocked
              ? ''
              : this.getProcessOptionsForGrant(row)
                .map(option => `<button type="button" class="dropdown-item process-option" data-appl-id="${applId}" data-decision="${option.value}">${option.label}</button>`)
                .join('');
            const disabledClass = options ? '' : ' disabled';
            const actionButtonHtml = isLocked
              ? `<button type="button" class="btn btn-sm btn-outline-success process-toggle locked" disabled aria-disabled="true">Locked <i class="fas fa-lock ms-1"></i></button>`
              : `<button type="button" class="btn btn-sm btn-outline-primary process-toggle${disabledClass}" data-appl-id="${applId}">Process <i class="far fa-chevron-down"></i></button>`;

            return `
              <div class="d-flex flex-column align-items-center gap-1 action-cell-wrap">
                ${detailsButtonHtml}
                <div class="btn-group process-dropdown-wrap">
                  ${actionButtonHtml}
                  <div class="dropdown-menu process-menu">
                    ${options}
                  </div>
                </div>
              </div>
            `;
          }
        }//17
      ],
      dom: '<"dt-controls dt-top"l<"ms-4"i><"ms-auto"B<"d-inline-block"p>>>rt<"dt-controls"<"me-auto"i>p>',
      buttons: [
        {
          extend: 'excel',
          className: 'btn-excel btn-export-all',
          titleAttr: 'Export',
          text: 'Export',
          title: null,
          header: true,
          exportOptions: {
            columns: [],
            orthogonal: 'export'
          }
        }
      ],
      order: [
        [1, 'asc'],
        [13, 'asc']
      ],
      fixedColumns: { left: 1, right: 1 },
      rowCallback: (row: Node, data: FundingSubmissionListGrantDto) => {
        this.dtOptions.columns.forEach((column: any, ind: number) => {
          if (column.ngTemplateRef) {
            const cell = row.childNodes.item(ind);
            if (cell && cell.childNodes.length > 1) {
              $(cell.childNodes.item(0)).remove();
            }
          }
        });

        const $cb = $('.select-checkbox', row);
        if (this.selectedRows.has(Number((data as any).applId))) {
          $cb.addClass('selected');
        } else {
          $cb.removeClass('selected');
        }
      },
      headerCallback: (thead: Node, _data: any[]) => {
        $('.select-checkbox', thead).removeClass('selected').off('click');
      },
      drawCallback: () => {
        this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
          dt.columns.adjust();
          const exportButton = (dt as any).button('.btn-export-all');
          if (dt.rows({ search: 'applied' }).count() > 0) {
            exportButton.enable();
          } else {
            exportButton.disable();
          }
          this.syncExpandedDetailWidths(dt);
          this.bindHorizontalDragScroll(dt);
          this.bindSelectionEvents(dt);
          this.bindActionEvents(dt);
          this.bindDocLinkEvents(dt);
        });
      },
      initComplete: () => {
        this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
          dt.columns.adjust();
          this.bindHorizontalDragScroll(dt);
        });
      }
    };

    this.dtOptions.buttons[0].exportOptions.columns = this.dtOptions.columns
      .map((column: { title?: string }, index: number) => ({ column, index }))
      .filter(({ column }: { column: { title?: string } }) => Boolean(column.title) && column.title !== 'Action')
      .map(({ index }: { index: number }) => index);

    setTimeout(() => this.dtTrigger.next(null));
  }

  get hasLockedGrantSelected(): boolean {
    return Array.from(this.selectedRows.keys()).some(applId => this.isApplIdLocked(applId));
  }

  get hasLockableDecisions(): boolean {
    return this.grants.some(grant => this.isLockableDecision(grant));
  }

  get allGrantsLocked(): boolean {
    return this.grants.length > 0 && this.grants.every(grant => this.isGrantLocked(grant));
  }

  get isLockActionDisabled(): boolean {
    return !this.hasLockableDecisions || this.isLockingDecisions;
  }

  goToDirectorBulkEdit(): void {
    if (this.isOgaLeadershipView) {
      return;
    }
    this.bulkEditErrorMessage = '';
    const selectedGrants = Array.from(this.selectedRows.values()).map(selected =>
      this.grants.find(grant => Number(grant.applId) === Number(selected.applId)) || selected);
    const ineligibleGrants = selectedGrants.filter(grant => this.isGrantLocked(grant));
    if (ineligibleGrants.length) {
      this.bulkEditErrorMessage = `The following grant application(s) ${ineligibleGrants.map(grant => grant.grantNumber).join(', ')} are not eligible for bulk edit. Please remove these grants from your selection and click the "Bulk Decision" button again.`;
      return;
    }
    if (!selectedGrants.length) {
      return;
    }

    const selectedApplIds = selectedGrants
      .map(grant => Number(grant?.applId))
      .filter(applId => Number.isFinite(applId) && applId > 0);

    const fundingListViewState = {
      listId: this.listId,
      selectedTab: this.selectedTab,
      selectedDoc: this.selectedDoc,
      selectedApplIds
    };
    history.replaceState({ ...history.state, fundingListViewState }, document.title);

    this.router.navigate(['/funding-submissions/director-bulk-edit'], {
      queryParams: {
        listId: this.listId,
        selectionDate: this.pageTitle,
        selectedApplIds: selectedApplIds.join(',')
      },
      state: {
        listId: this.listId,
        selectionDate: this.pageTitle,
        grants: selectedGrants,
        selectedApplIds,
        fundingListViewState
      }
    });
  }

  onConfirmDecisionsClick(): void {
    if (this.isOgaLeadershipView || this.isLockActionDisabled) {
      return;
    }
    this.confirmDecisionsModalRef = this.modalService.open(this.confirmDecisionsWarningModalRef, { centered: true });
  }

  onCancelConfirmDecisions(): void {
    this.confirmDecisionsModalRef?.dismiss();
  }

  onProceedConfirmDecisions(): void {
    if (this.isOgaLeadershipView || this.isLockingDecisions) {
      return;
    }

    this.isLockingDecisions = true;
    this.lockErrorMessage = '';
    this.fundingSubmissionsService.confirmApprovalsAndRejections(this.listId)
      .pipe(finalize(() => this.isLockingDecisions = false))
      .subscribe({
        next: () => {
          this.confirmDecisionsModalRef?.close();
          this.decisionSuccessMessage =
            'Success! All Approved and Rejected grants have been confirmed and their decisions can no longer be changed.';
          this.loadListMeta();
        },
        error: (err) => {
          this.logger.error('Failed to lock NCI Director decisions', err);
          this.confirmDecisionsModalRef?.close();
          this.decisionSuccessMessage = '';
          this.lockErrorMessage = this.getLockDecisionsErrorMessage(err);
          if (Number(err?.status) === 409) {
            // A competing lock may have succeeded; show the server's lock state rather than guessing.
            this.loadListMeta();
          }
        }
      });
  }

  private getLockDecisionsErrorMessage(err: any): string {
    const status = Number(err?.status);
    if (status === 403) return 'You are not authorized to lock NCI Director decisions.';
    if (status === 409) return 'There are no Approve or Reject decisions available to lock. They may already be locked.';
    return unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
  }

  ngOnDestroy(): void {
    if (this.decisionRefreshSubscription && !this.decisionRefreshSubscription.closed) {
      this.decisionRefreshSubscription.unsubscribe();
    }
    this.unbindHorizontalDragScroll();
    $(document).off(this.processMenuOutsideClickNamespace);
    this.confirmDecisionsModalRef?.close();
    this.grantDecisionModalRef?.close();
    this.detailComponentsByApplId.forEach(componentRef => componentRef?.destroy?.());
    this.detailComponentsByApplId.clear();

    if (this.dtTrigger && !this.dtTrigger.closed) {
      this.dtTrigger.unsubscribe();
    }
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
      dt.columns.adjust();
      this.syncExpandedDetailWidths(dt);
    });
  }

  selectTab(tabId: NciTabId): void {
    this.selectedTab = tabId;
    this.selectedDoc = this.appliedDoc;
    this.clearSelections();
    this.reloadTable();
  }

  selectDoc(doc: string): void {
    this.selectedDoc = doc;
  }

  get grantNumberCount(): number {
    return parseGrantNumbers(this.grantNumbers || '').length;
  }

  get grantNumberValidationMessage(): string | null {
    if (this.grantNumberCount > MAX_GRANT_NUMBER_COUNT) {
      return 'Do not exceed 1,000 Grant Numbers.';
    }
    return null;
  }

  get showGrantNumberValidation(): boolean {
    return this.grantNumbersInteracted && !!this.grantNumberValidationMessage;
  }

  searchGrantNumbers(): void {
    const grantNumbers = parseGrantNumbers(this.grantNumbers || '');
    if (grantNumbers.length > MAX_GRANT_NUMBER_COUNT) {
      this.grantNumbersInteracted = true;
      return;
    }

    this.appliedGrantNumbers = grantNumbers.length
      ? new Set(grantNumbers.map(grantNumber => this.normalizeValue(grantNumber)))
      : null;
    this.appliedDoc = this.selectedDoc;
    this.clearSelections();
    this.reloadTable();
  }

  resetGrantNumberSearch(): void {
    this.clearGrantNumberFilterState();
    this.clearSelections();
    this.reloadTable();
  }

  private clearGrantNumberFilterState(): void {
    this.grantNumbers = '';
    this.grantNumbersInteracted = false;
    this.selectedDoc = '';
    this.appliedGrantNumbers = null;
    this.appliedDoc = '';
  }

  get canViewPdf(): boolean {
    return this.selectedRows.size > 0 && !!this.selectedViewDoc;
  }

  onViewDocChange(value: string | string[]): void {
    this.selectedViewDoc = Array.isArray(value) ? value[0] : value;
    this.cdr.markForCheck();
  }

  viewPDF(): void {
    const applIds = Array.from(this.selectedRows.keys());
    if (!applIds.length || !this.selectedViewDoc) {
      return;
    }

    if (this.selectedViewDoc === 'JST') {
      this.openGrantDocuments(applIds, 'justification-pdf');
      return;
    }

    this.openGrantDocuments(applIds, 'document-report', this.selectedViewDoc);
  }

  get docs(): string[] {
    const docsForTab = this.grants
      .filter(grant => this.matchesTab(grant))
      .map(grant => String(grant.doc || '').trim())
      .filter(doc => !!doc);
    return Array.from(new Set(docsForTab)).sort();
  }

  get availableDocs(): string[] {
    return this.docs.filter(doc => this.getDocCount(doc) > 0);
  }

  get filteredGrants(): FundingSubmissionListGrantDto[] {
    return this.grants.filter(grant => {
      const tabMatch = this.matchesTab(grant);
      const docMatch = !this.appliedDoc || this.normalizeValue(grant.doc) === this.normalizeValue(this.appliedDoc);
      const grantNumberMatch = !this.appliedGrantNumbers ||
        this.appliedGrantNumbers.has(this.normalizeValue(grant.grantNumber));
      return tabMatch && docMatch && grantNumberMatch;
    });
  }

  getTabCount(tabId: NciTabId): number {
    return this.grants.filter(grant => this.matchesTab(grant, tabId)).length;
  }

  getDocCount(doc: string): number {
    const normalizedDoc = this.normalizeValue(doc);
    return this.grants.filter(grant => {
      const tabMatch = this.matchesTab(grant);
      const docMatch = this.normalizeValue(grant.doc) === normalizedDoc;
      return tabMatch && docMatch;
    }).length;
  }

  get showSelectedDocSummary(): boolean {
    return !!this.selectedDoc;
  }

  get selectedDocSummary(): DocSummary {
    const selectedDoc = this.selectedDoc;
    const normalizedDoc = this.normalizeValue(selectedDoc);
    const docRows = this.grants.filter(grant =>
      this.isInNciDirectorReview(grant) && this.normalizeValue(grant.doc) === normalizedDoc
    );
    const recommendedTotal = docRows.reduce((sum, grant) => {
      const amount = Number(grant.docRecommendedAmount ?? 0);
      return sum + (Number.isFinite(amount) ? amount : 0);
    }, 0);

    return {
      doc: selectedDoc,
      recommendedTotal
    };
  }

  private matchesTab(grant: FundingSubmissionListGrantDto, tabId: NciTabId = this.selectedTab): boolean {
    if (!this.isInNciDirectorReview(grant)) {
      return false;
    }

    const decision = this.normalizeValue(grant.nciDecision);
    const recused = grant.recusedFlag === true;

    if (tabId === 'all') return true;
    if (tabId === 'pending') return !decision && !recused;
    if (tabId === 'approved') return decision === 'APPROVE';
    if (tabId === 'hold') return decision === 'HOLD';
    if (tabId === 'rejected') return decision === 'REJECTED';
    if (tabId === 'recusals') return recused;
    return true;
  }

  private isInNciDirectorReview(grant: FundingSubmissionListGrantDto): boolean {
    const reviewStatusCode = this.normalizeValue((grant as any)?.reviewStatusCode);
    if (reviewStatusCode) {
      return reviewStatusCode === 'DIRECTORREVIEW';
    }

    const reviewStatus = this.normalizeValue(grant?.reviewStatus);
    return reviewStatus.includes('DIRECTOR');
  }

  private isGrantLocked(grant: FundingSubmissionListGrantDto | null | undefined): boolean {
    return !!grant?.lockedDate;
  }

  private isApplIdLocked(applId: number): boolean {
    return this.isGrantLocked(this.grants.find(grant => Number(grant?.applId) === applId));
  }

  private isLockableDecision(grant: FundingSubmissionListGrantDto): boolean {
    return !this.isGrantLocked(grant)
      && this.normalizeValue(grant?.docDecision) === LOCKABLE_DOC_DECISION
      && this.isInNciDirectorReview(grant)
      && LOCKABLE_NCI_DECISIONS.has(this.normalizeValue(grant?.nciDecision));
  }

  private normalizeValue(value: string | null | undefined): string {
    return (value || '').trim().toUpperCase();
  }

  private loadListMeta(): void {
    this.fundingSubmissionsService.getListDetail(this.listId).subscribe({
      next: (detail: any) => {
        this.loadErrorMessage = '';
        this.pageTitle = detail.selectionDateName;
        this.status = detail.currentStatusDescrip || '';
        this.listStatus = detail.currentStatusDescrip || '';
        const grants = this.extractGrantsFromDetail(detail);
        this.totalNumberOfGrants = detail.totalGrants ?? grants.length;
        this.grants = grants;
        this.docRecommendedTotals = this.buildDocRecommendedTotals(this.grants);
        this.docRecommendedTotal = detail.totalDocRecAmt ?? Object.values(this.docRecommendedTotals).reduce((sum, amount) => sum + amount, 0);

        if (!this.restoreFundingListViewState()) {
          this.selectDefaultDirectorTab();
        }
        this.reloadTable();
      },
      error: err => {
        this.logger.error('Failed to load funding list detail', err);
        this.loadErrorMessage = unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
        this.clearListData();
      }
    });
  }

  private extractGrantsFromDetail(detail: any): FundingSubmissionListGrantDto[] {
    const candidates = [
      detail?.grants,
      detail?.fundingSubmissionListGrants,
      detail?.fundingSubmissionListGrantDtos,
      detail?.listGrants,
      detail?.items
    ];

    for (const candidate of candidates) {
      if (Array.isArray(candidate) && candidate.length) {
        return candidate as FundingSubmissionListGrantDto[];
      }
    }

    if (Array.isArray(detail?.grants)) {
      return detail.grants as FundingSubmissionListGrantDto[];
    }

    return [];
  }

  private clearListData(): void {
    this.status = '';
    this.listStatus = '';
    this.totalNumberOfGrants = 0;
    this.docRecommendedTotal = 0;
    this.grants = [];
    this.docRecommendedTotals = {};
    this.clearGrantNumberFilterState();
    this.clearSelections();
    this.reloadTable();
  }

  private buildDocRecommendedTotals(grants: FundingSubmissionListGrantDto[]): { [doc: string]: number } {
    return grants.reduce((acc: { [doc: string]: number }, grant: FundingSubmissionListGrantDto) => {
      if (!this.isInNciDirectorReview(grant)) {
        return acc;
      }

      const doc = String(grant.doc || '').trim();
      if (!doc) {
        return acc;
      }
      const amount = Number(grant.docRecommendedAmount ?? 0);
      acc[doc] = (acc[doc] || 0) + (Number.isFinite(amount) ? amount : 0);
      return acc;
    }, {});
  }

  private selectDefaultDirectorTab(): void {
    this.selectedTab = this.getTabCount('pending') > 0 ? 'pending' : 'all';
  }

  private restoreFundingListViewState(): boolean {
    const navigationState = history.state;
    const viewState = navigationState?.fundingListViewState;
    if (viewState?.listId !== this.listId
      || !this.tabs.some(tab => tab.id === viewState.selectedTab)
      || typeof viewState.selectedDoc !== 'string'
      || !Array.isArray(viewState.selectedApplIds)) {
      return false;
    }

    this.selectedTab = viewState.selectedTab;
    this.selectedDoc = viewState.selectedDoc;
    this.grantNumbers = '';
    this.grantNumbersInteracted = false;
    this.appliedGrantNumbers = null;
    // Keep the existing DOC-only filter when returning from Bulk Decision.
    this.appliedDoc = viewState.selectedDoc;
    const selectedApplIds = new Set(viewState.selectedApplIds);
    this.selectedRows.clear();
    this.filteredGrants.forEach(grant => {
      const applId = Number(grant.applId);
      if (selectedApplIds.has(applId)) {
        this.selectedRows.set(applId, grant);
      }
    });
    const { fundingListViewState, ...remainingState } = navigationState;
    history.replaceState(remainingState, document.title);
    return true;
  }

  private bindSelectionEvents(dt: DataTables.Api): void {
    const $container = $(dt.table(0).container());
    const $tableNode = $(dt.table(0).node());
    this.stampCheckboxApplIds(dt, $container);
    let previousOrder = JSON.stringify(dt.order());

    $tableNode
      .off('order.dt.fundingClearSelections')
      .on('order.dt.fundingClearSelections', () => {
        const currentOrder = JSON.stringify(dt.order());
        if (currentOrder !== previousOrder) {
          previousOrder = currentOrder;
          this.clearSelectedRows($container);
        }
      });

    $container
      .off('click.fundingSelectAll', 'thead .select-checkbox')
      .on('click.fundingSelectAll', 'thead .select-checkbox', () => {
        const $headers = $container.find('thead .select-checkbox');
        const shouldSelectAll = !$headers.first().hasClass('selected');

        if (!shouldSelectAll) {
          $headers.removeClass('selected');
          $container.find('tbody .select-checkbox').removeClass('selected');
          this.selectedRows.clear();
          this.cdr.markForCheck();
          return;
        }

        $headers.addClass('selected');
        $container.find('tbody .select-checkbox').addClass('selected');

        this.selectedRows.clear();
        const rows = dt.rows({ search: 'applied' }).data().toArray() as FundingSubmissionListGrantDto[];
        rows.forEach((row: FundingSubmissionListGrantDto) => {
          const applId = Number(row?.applId);
          if (Number.isFinite(applId)) {
            this.selectedRows.set(applId, row);
          }
        });

        this.cdr.markForCheck();
      });

    $container
      .off('click.fundingSelectRow', 'tbody .select-checkbox')
      .on('click.fundingSelectRow', 'tbody .select-checkbox', (event: any) => {
        const cell = event.currentTarget as HTMLElement;
        const applIdAttr = this.resolveCheckboxApplId(dt, cell);
        const applId = Number(applIdAttr);
        if (!Number.isFinite(applId)) {
          return;
        }

        const currentRows = dt.rows({ search: 'applied' }).data().toArray() as FundingSubmissionListGrantDto[];
        const rowData = currentRows.find((row: FundingSubmissionListGrantDto) => Number(row?.applId) === applId);
        if (!rowData) {
          return;
        }

        const shouldSelect = !$(cell).hasClass('selected');
        $container.find(`tbody .select-checkbox[data-applid="${applId}"]`).toggleClass('selected', shouldSelect);

        if (shouldSelect) {
          this.selectedRows.set(applId, rowData);
        } else {
          this.selectedRows.delete(applId);
        }

        this.syncHeaderSelectionState(dt, $container);
        this.cdr.markForCheck();
      });

    this.syncHeaderSelectionState(dt, $container);
  }

  private clearSelectedRows(container?: JQuery<HTMLElement>): void {
    this.selectedRows.clear();
    if (container) {
      container.find('thead .select-checkbox').removeClass('selected');
      container.find('tbody .select-checkbox').removeClass('selected');
    }
    this.cdr.markForCheck();
  }

  private syncHeaderSelectionState(dt: DataTables.Api, container: JQuery<HTMLElement>): void {
    const rows = dt.rows({ search: 'applied' }).data().toArray() as FundingSubmissionListGrantDto[];
    const hasRows = rows.length > 0;
    const allSelected = hasRows && rows.every((row: FundingSubmissionListGrantDto) => {
      const applId = Number(row?.applId);
      return Number.isFinite(applId) && this.selectedRows.has(applId);
    });

    container.find('thead .select-checkbox').toggleClass('selected', allSelected);
  }

  private stampCheckboxApplIds(dt: DataTables.Api, container: JQuery<HTMLElement>): void {
    const currentRows = dt.rows({ page: 'current', order: 'current', search: 'applied' }).data().toArray() as FundingSubmissionListGrantDto[];
    container.find('tbody').each(function() {
      const $checkboxCells = $(this).find('td.select-checkbox');
      $checkboxCells.each((checkboxIndex: number, cellEl: Element) => {
        let applIdValue = '';
        const $row = $(cellEl).closest('tr');
        const dtRowIndexAttr = String($row.attr('data-dt-row') || '').trim();
        if (dtRowIndexAttr && !isNaN(Number(dtRowIndexAttr))) {
          const rowData = dt.row(Number(dtRowIndexAttr)).data() as FundingSubmissionListGrantDto;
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
      const rowData = dt.row(Number(dtRowIndexAttr)).data() as FundingSubmissionListGrantDto;
      if (rowData?.applId != null) {
        return String(rowData.applId);
      }
    }

    const checkboxIndex = $(checkboxEl).closest('tbody').find('td.select-checkbox').index(checkboxEl);
    const currentRows = dt.rows({ page: 'current', order: 'current', search: 'applied' }).data().toArray() as FundingSubmissionListGrantDto[];
    const fallbackRow = checkboxIndex >= 0 ? currentRows[checkboxIndex] : null;
    return fallbackRow?.applId != null ? String(fallbackRow.applId) : '';
  }

  private bindDocLinkEvents(dt: DataTables.Api): void {
    const $tableBody = $(dt.table(0).body());
    $tableBody
      .off('click', '.doc-open-link')
      .on('click', '.doc-open-link', (event: any) => {
        event.preventDefault();
        event.stopPropagation();

        const $link = $(event.currentTarget);
        const applId = Number($link.data('appl-id'));
        const docType = String($link.data('doc-type') || '');

        if (!Number.isFinite(applId) || !docType) {
          return;
        }

        if (docType === 'JST') {
          this.openGrantDocuments([applId], 'justification-pdf');
          return;
        }

        this.openGrantDocuments([applId], 'document-report', docType);
      });
  }

  private bindActionEvents(dt: DataTables.Api): void {
    const $tableBody = $(dt.table(0).body());

    $(document)
      .off(this.processMenuOutsideClickNamespace)
      .on(this.processMenuOutsideClickNamespace, (event: any) => {
        const target = event?.target as HTMLElement | null;
        if (target?.closest('.process-dropdown-wrap')) {
          return;
        }

        this.closeOpenProcessMenus();
      });

    $tableBody
      .off('click', '.toggle-details')
      .on('click', '.toggle-details', (event: any) => {
        const $button = $(event.currentTarget);
        const applId = Number($button.data('appl-id'));
        const tr = $button.closest('tr');
        const row = dt.row(tr as any);

        if (!Number.isFinite(applId)) {
          return;
        }

        if (row.child.isShown()) {
          this.handleDetailRowClose(applId, row, tr, $button.find('i'));
        } else {
          const rowData = row.data() as FundingSubmissionListGrantDto;
          this.expandDetailRow(applId, row, tr, rowData, $button.find('i'));
        }
      });

    $tableBody
      .off('click', '.process-toggle')
      .on('click', '.process-toggle', (event: any) => {
        event.preventDefault();
        event.stopPropagation();
        const $toggle = $(event.currentTarget);
        if ($toggle.hasClass('disabled')) {
          return;
        }

        const tr = $toggle.closest('tr');
        const row = dt.row(tr as any);
        const applId = Number($toggle.data('appl-id'));
        const rowData = row.data() as FundingSubmissionListGrantDto;
        if (this.isGrantLocked(rowData) || this.isApplIdLocked(applId)) {
          return;
        }

        if (Number.isFinite(applId) && rowData) {
          this.ensureGrantRowExpanded(applId, row, tr, rowData);
        }

        const $menu = $toggle.siblings('.process-menu');
        $tableBody.find('.process-menu').not($menu).removeClass('show');
        $tableBody.find('td').removeClass('menu-open');
        $menu.toggleClass('show');
        if ($menu.hasClass('show')) {
          $toggle.closest('td').addClass('menu-open');
        }
      });

    $tableBody
      .off('click', '.process-option')
      .on('click', '.process-option', (event: any) => {
        event.preventDefault();
        event.stopPropagation();
        const $option = $(event.currentTarget);
        const applId = Number($option.data('appl-id'));
        const decision = String($option.data('decision') || '');
        const tr = $option.closest('tr');
        const row = dt.row(tr as any);
        const rowData = row.data() as FundingSubmissionListGrantDto;
        if (this.isGrantLocked(rowData) || this.isApplIdLocked(applId)) {
          return;
        }

        this.onProcessDecisionSelect(applId, decision as 'Approve' | 'Hold' | 'Rejected', undefined, undefined, rowData);
        $option.closest('.process-menu').removeClass('show');
        $option.closest('td').removeClass('menu-open');
        this.cdr.markForCheck();
      });

    $tableBody
      .off('click', 'td')
      .on('click', 'td', () => {
        this.closeOpenProcessMenus();
      });
  }

  private closeOpenProcessMenus(): void {
    $('.funding-lists-page .process-menu').removeClass('show');
    $('.funding-lists-page td.menu-open').removeClass('menu-open');
  }

  private shouldExpandDetailForProcessDropdown(dt: DataTables.Api, tr: JQuery): boolean {
    const currentRowElement = tr.get(0) as HTMLElement | undefined;
    if (!currentRowElement) {
      return false;
    }

    const visibleRows = (dt.rows({ search: 'applied' }).nodes().toArray() as HTMLElement[])
      .filter(rowEl => !rowEl.classList.contains('child'));

    if (!visibleRows.length) {
      return false;
    }

    if (visibleRows.length === 1) {
      return true;
    }

    return visibleRows[visibleRows.length - 1] === currentRowElement;
  }

  private getPiMailSubject(row: FundingSubmissionListGrantDto): string {
    const grant = row?.grantNumber || '';
    const piName = row?.piName || '';
    let lastName = piName;

    if (piName.includes(',')) {
      lastName = piName.split(',')[0].trim();
    } else {
      const parts = piName.trim().split(/\s+/);
      lastName = parts.length ? parts[parts.length - 1] : piName;
    }

    return `${grant} - ${lastName}`.trim();
  }

  private getDocNciSelectionDisplay(row: FundingSubmissionListGrantDto): string {
    const name = String(row?.docNciSelectionName || '').trim();
    if (name) {
      return name;
    }
    return '';
  }

  private getAnnualOrMyfDisplay(row: FundingSubmissionListGrantDto): string {
    const code = this.normalizeValue(row?.annualOrMyf);
    if (code) return code;
    else {
      return '';
    }
  }

  private getProcessOptionsForGrant(grant: FundingSubmissionListGrantDto): ProcessOption[] {
    if (this.isOgaLeadershipView || this.isGrantLocked(grant)) {
      return [];
    }

    const allOptions: ProcessOption[] = [
      { label: 'Approve', value: 'Approve' },
      { label: 'On Hold', value: 'Hold' },
      { label: 'Reject', value: 'Rejected' }
    ];

    let options = allOptions;
    if (this.selectedTab === 'approved') {
      options = allOptions.filter(option => option.value !== 'Approve');
    } else if (this.selectedTab === 'hold') {
      options = allOptions.filter(option => option.value !== 'Hold');
    } else if (this.selectedTab === 'rejected') {
      options = allOptions.filter(option => option.value !== 'Rejected');
    }

    const currentDecision = this.normalizeValue(grant?.nciDecision);
    return options.filter(option => this.normalizeValue(option.value) !== currentDecision);
  }

  private onProcessDecisionSelect(
    applId: number,
    decision: 'Approve' | 'Hold' | 'Rejected',
    row?: any,
    tr?: JQuery,
    rowData?: FundingSubmissionListGrantDto
  ): void {
    if (this.isOgaLeadershipView || !Number.isFinite(applId)) {
      return;
    }

    const grantRow = rowData || this.grants.find(grant => Number(grant.applId) === applId);
    if (!grantRow || this.isGrantLocked(grantRow) || this.isApplIdLocked(applId)) {
      return;
    }

    if (row && tr) {
      this.ensureGrantRowExpanded(applId, row, tr, grantRow);
    }

    this.openGrantDecisionModal(grantRow, decision);
  }

  onCancelGrantDecision(): void {
    this.pendingDecision = null;
    this.pendingDecisionGrant = null;
    this.pendingDecisionGrantNumber = '';
    this.pendingDecisionNote = '';
    this.pendingDecisionValidationMessage = '';
    this.grantDecisionModalRef?.dismiss();
  }

  onConfirmGrantDecision(): void {
    if (this.isOgaLeadershipView || !this.pendingDecision || !this.pendingDecisionGrant) {
      return;
    }

    if ((this.pendingDecision === 'Hold' || this.pendingDecision === 'Rejected')
      && !String(this.pendingDecisionNote || '').trim()) {
      this.pendingDecisionValidationMessage = 'NCI Director Note is required.';
      return;
    }

    this.pendingDecisionValidationMessage = '';

    const nciDecision = this.toNciDecisionEnum(this.pendingDecision);
    if (!nciDecision) {
      this.pendingDecisionValidationMessage = 'Invalid NCI Director decision selected.';
      return;
    }

    const item: NciDecisionItem = {
      applId: Number(this.pendingDecisionGrant.applId),
      nciDecision
    };

    // Backend contract: empty string clears note for Approve, non-empty required for Hold/Rejected.
    item.nciDirectorNotes = String(this.pendingDecisionNote || '').trim();

    const request: FundingSubmissionNciDecisionRequestDto = { items: [item] };

    this.fundingSubmissionsService.saveNciDecisions(request, this.listId).subscribe({
      next: () => {
        this.pendingDecisionGrant!.nciDecision = this.pendingDecision!;
        this.pendingDecisionGrant!.nciDecisionByName = undefined;
        this.pendingDecisionGrant!.nciDecisionDate = undefined;
        (this.pendingDecisionGrant as any).nciDirectorNotes = item.nciDirectorNotes;

        const decisionText = this.pendingDecision === 'Approve'
          ? 'approved'
          : this.pendingDecision === 'Hold'
            ? 'placed on hold'
            : 'rejected';
        this.decisionSuccessMessage = `Success! Grant ${this.pendingDecisionGrantNumber} has been ${decisionText}.`;
        this.scrollToTopForDecisionFeedback();

        this.grantDecisionModalRef?.close();
        this.reloadTable();
        this.refreshNciDecisionMetadata();
      },
      error: (err) => {
        this.logger.error('Failed to save NCI Director process decision', err);
        this.pendingDecisionValidationMessage = this.getNciDecisionSaveErrorMessage(err);
      }
    });
  }

  private scrollToTopForDecisionFeedback(): void {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  private refreshNciDecisionMetadata(): void {
    if (this.decisionRefreshSubscription && !this.decisionRefreshSubscription.closed) {
      this.decisionRefreshSubscription.unsubscribe();
    }
    const listId = this.listId;
    this.decisionRefreshSubscription = this.fundingSubmissionsService.getListDetail(listId).subscribe({
      next: detail => {
        if (this.listId !== listId) return;
        const refreshedGrants = new Map(this.extractGrantsFromDetail(detail)
          .map(grant => [Number(grant.applId), grant]));
        const currentGrants = new Set([...this.grants, ...this.selectedRows.values()]);
        currentGrants.forEach(grant => {
          const refreshed = refreshedGrants.get(Number(grant.applId));
          if (!refreshed) return;
          grant.nciDecision = refreshed.nciDecision;
          grant.nciDecisionByName = refreshed.nciDecisionByName;
          grant.nciDecisionDate = refreshed.nciDecisionDate;
          grant.nciDirectorNotes = refreshed.nciDirectorNotes;
          grant.lockedBy = refreshed.lockedBy;
          grant.lockedDate = refreshed.lockedDate;
        });
        this.loadErrorMessage = '';
        this.reloadTable();
      },
      error: err => {
        if (this.listId !== listId) return;
        this.logger.error('Failed to refresh saved NCI Director decisions', err);
        this.loadErrorMessage = `${unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'))} The decision was saved, but its details could not be refreshed. Please refresh the page to see the latest decision details.`;
      }
    });
  }

  private toNciDecisionEnum(value: ProcessOption['value'] | null): NciDecisionItem.NciDecisionEnum | null {
    if (value === 'Approve' || value === 'Hold' || value === 'Rejected') {
      return value;
    }
    return null;
  }

  private getNciDecisionSaveErrorMessage(err: any): string {
    const status = Number(err?.status);
    if (status === 400) return 'Unable to save. Please review NCI Decision/Notes values and try again.';
    if (status === 403) return 'You are not authorized to save NCI Director decisions.';
    if (status === 404) return 'Funding list or active membership was not found.';
    if (status === 409) return 'This grant is locked or no longer eligible for updates.';
    return unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
  }

  get grantDecisionModalTitle(): string {
    if (this.pendingDecision === 'Approve') return 'Approve Grant';
    if (this.pendingDecision === 'Hold') return 'Place Grant On Hold';
    if (this.pendingDecision === 'Rejected') return 'Reject Grant';
    return 'Grant Decision';
  }

  get grantDecisionModalMessage(): string {
    if (this.pendingDecision === 'Approve') {
      return 'Clicking OK will approve this grant for funding. Are you sure you want to continue?';
    }
    if (this.pendingDecision === 'Hold') {
      return 'Clicking OK will place this grant on hold. Are you sure you want to continue?';
    }
    if (this.pendingDecision === 'Rejected') {
      return 'Clicking OK will reject this grant for funding. Are you sure you want to continue?';
    }
    return '';
  }

  get grantDecisionNotesLabel(): string {
    return this.pendingDecision === 'Approve' ? 'Add Notes (optional)' : 'Add Notes';
  }

  private openGrantDecisionModal(grant: FundingSubmissionListGrantDto, decision: ProcessOption['value']): void {
    if (this.isOgaLeadershipView) {
      return;
    }
    this.pendingDecision = decision;
    this.pendingDecisionGrant = grant;
    this.pendingDecisionGrantNumber = String(grant?.grantNumber || '').trim();
    this.pendingDecisionNote = String((grant as any)?.nciDirectorNotes || '').trim();
    this.pendingDecisionValidationMessage = '';
    this.grantDecisionModalRef = this.modalService.open(this.grantDecisionModalTemplateRef, { centered: true });
  }

  private ensureGrantRowExpanded(applId: number, row: any, tr: JQuery, rowData: FundingSubmissionListGrantDto): void {
    if (row.child && row.child.isShown && row.child.isShown()) {
      return;
    }

    const toggleIcon = tr.find('.toggle-details i');
    this.expandDetailRow(applId, row, tr, rowData, toggleIcon);
  }

  private expandDetailRow(
    applId: number,
    row: any,
    tr: JQuery,
    rowData: FundingSubmissionListGrantDto,
    toggleIcon: JQuery
  ): void {
    const hostElement = document.createElement('div');
    hostElement.classList.add('detail-row-sticky');

    const componentRef = createComponent(GrantDetailComponent, {
      environmentInjector: this.environmentInjector,
      hostElement
    });

    componentRef.instance.data = rowData;
    componentRef.instance.listId = this.listId;
    componentRef.instance.listStatus = this.listStatus || 'DOC Review';
    componentRef.instance.close.subscribe(() => {
      this.handleDetailRowClose(applId, row, tr, toggleIcon);
    });
    componentRef.instance.editModeExited.subscribe(() => {
      // Keep expanded row visible on edit cancel.
    });
    componentRef.instance.saved.subscribe(() => {
      row.invalidate().draw(false);
    });

    componentRef.changeDetectorRef.detectChanges();
    this.detailComponentsByApplId.set(applId, componentRef);

    row.child(hostElement).show();
    tr.addClass('shown');
    this.syncExpandedDetailWidths();
    this.scheduleTableLayoutSync();
    toggleIcon.removeClass('fa-plus-circle').addClass('fa-minus-circle');
  }

  private handleDetailRowClose(applId: number, row: any, tr: JQuery, toggleIcon: JQuery): void {
    this.detailComponentsByApplId.get(applId)?.destroy?.();
    this.detailComponentsByApplId.delete(applId);

    if (row.child.isShown()) {
      row.child.hide();
      tr.removeClass('shown');
      this.scheduleTableLayoutSync();
      toggleIcon.removeClass('fa-minus-circle').addClass('fa-plus-circle');
    }
  }

  private scheduleTableLayoutSync(): void {
    this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
      const relayout = (): void => {
        dt.columns.adjust();
        this.syncExpandedDetailWidths(dt);

        const fixedColumnsApi = (dt as any).fixedColumns?.();
        if (fixedColumnsApi && typeof fixedColumnsApi.relayout === 'function') {
          fixedColumnsApi.relayout();
        }
      };

      // Run twice to cover the moment the vertical scrollbar is introduced/removed.
      requestAnimationFrame(() => {
        relayout();
        requestAnimationFrame(() => relayout());
      });
    });
  }

  private openGrantDocuments(applIds: number[], endpoint: 'document-report' | 'justification-pdf', docType?: string): void {
    const body = endpoint === 'justification-pdf' ? { applIds } : { applIds, docType };

    this.loaderService.show();
    this.http
      .post(`/i2efsws/api/v1/funding-submissions/lists/${this.listId}/${endpoint}`, body, { responseType: 'blob' })
      .pipe(finalize(() => this.loaderService.hide()))
      .subscribe({
        next: (blob: Blob) => {
          if (!blob || blob.size === 0) {
            return;
          }
          const pdfBlob = blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' });
          const url = window.URL.createObjectURL(pdfBlob);
          window.open(url, 'session');
          window.setTimeout(() => window.URL.revokeObjectURL(url), 0);
        },
        error: (error: HttpErrorResponse) => {
          this.logger.error('Unable to open grant document PDF', error);
        }
      });
  }

  private clearSelections(): void {
    this.selectedRows.clear();
    this.detailComponentsByApplId.forEach(componentRef => componentRef?.destroy?.());
    this.detailComponentsByApplId.clear();
    this.cdr.markForCheck();
  }

  private reloadTable(): void {
    this.dtElement?.dtInstance?.then(dt => dt.ajax.reload());
  }

  private syncExpandedDetailWidths(dt?: DataTables.Api): void {
    const applyWidth = (container: HTMLElement | null): void => {
      if (!container) {
        return;
      }

      const scrollBody = container.querySelector('.dataTables_scrollBody') as HTMLElement | null;
      const detailRows = container.querySelectorAll('.detail-row-sticky') as NodeListOf<HTMLElement>;
      const width = scrollBody?.clientWidth || 0;

      if (!width || !detailRows.length) {
        return;
      }

      detailRows.forEach((detailRow: HTMLElement) => {
        detailRow.style.width = `${width}px`;
      });
    };

    if (dt) {
      applyWidth(dt.table(0).container() as HTMLElement | null);
      return;
    }

    this.dtElement?.dtInstance?.then((dtInstance: DataTables.Api) => {
      applyWidth(dtInstance.table(0).container() as HTMLElement | null);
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

  private static formatReviewStatusWithDate(
    reviewStatus: string | null | undefined,
    reviewStatusDate: Date | string | null | undefined
  ): string {
    if (!reviewStatus) return '';
    const formattedDate = FundingListsComponent.formatReviewStatusDate(reviewStatusDate);
    return formattedDate ? `${reviewStatus} ${formattedDate}` : reviewStatus;
  }

  private static formatReviewStatusDate(reviewStatusDate: Date | string | null | undefined): string | null {
    if (reviewStatusDate == null || reviewStatusDate === '') return null;

    let year: number;
    let month: number;
    let day: number;

    if (reviewStatusDate instanceof Date) {
      if (Number.isNaN(reviewStatusDate.getTime())) return null;
      year = reviewStatusDate.getFullYear();
      month = reviewStatusDate.getMonth() + 1;
      day = reviewStatusDate.getDate();
    } else {
      const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:Z|([+-])(\d{2}):(\d{2}))?)?$/.exec(reviewStatusDate);
      if (!match) return null;

      year = Number(match[1]);
      month = Number(match[2]);
      day = Number(match[3]);
      if (match[4] !== undefined
        && (Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59)) return null;
      if (match[8] !== undefined) {
        const offsetHours = Number(match[9]);
        const offsetMinutes = Number(match[10]);
        if (offsetHours > 18 || offsetMinutes > 59 || (offsetHours === 18 && offsetMinutes !== 0)) return null;
      }
    }

    if (!FundingListsComponent.isValidReviewStatusDate(year, month, day)) return null;
    return `${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}/${String(year).padStart(4, '0')}`;
  }

  private static isValidReviewStatusDate(year: number, month: number, day: number): boolean {
    if (year < 0 || year > 9999 || month < 1 || month > 12 || day < 1) return false;
    const isLeapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, isLeapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return day <= daysInMonth[month - 1];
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
}
