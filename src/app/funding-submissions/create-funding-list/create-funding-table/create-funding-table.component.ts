import { AfterViewInit, Component, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output, TemplateRef, ViewChild } from '@angular/core';
import { Router } from '@angular/router';
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap';
import { DropdownOption } from '../../../shared/dropdown-option';
import { FoaCellRendererComponent } from '../../../table-cell-renderers/foa-cell-renderer/foa-cell-renderer.component';
import {
  FundingSubmissionsService,
  FundingSubmissionAddGrantsToListRequestDto,
  FundingSubmissionAddGrantsToListResultDto,
  FundingSubmissionAddGrantsPairConflictErrorDto,
  FundingSubmissionOriginalAmendmentConflictDto,
  FundingSubmissionGrantSearchCriteriaDto,
  FundingSubmissionSearchResultDto,
  SelectionDateCodeDto,
  Column,
  Order
} from '@cbiit/i2efsws-lib';
import { AppPropertiesService , LoaderService, NameRenderComponent } from '@cbiit/i2ecui-lib';
import { NGXLogger } from 'ngx-logger';
import { Subject, Subscription } from 'rxjs';
import { DataTableDirective } from 'angular-datatables';
import {
  FullGrantNumberCellRendererComponent
} from '../../../table-cell-renderers/full-grant-number-renderer/full-grant-number-cell-renderer.component';
import { DatatableThrottle } from '../../../utils/datatable-throttle';
import { CancerActivityCellRendererComponent } from 'src/app/table-cell-renderers/cancer-activity-cell-renderer/cancer-activity-cell-renderer.component';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FundingSubmDropdownLookupService } from '../../funding-subm-dropdown-lookup.service';
import { unexpectedErrorMessage } from '../../doc-pay-defaults';

declare var $: any;

// The installed generated client predates this optional display field; existsInListSelectionDate stays the code.
type GrantSearchResultRow = FundingSubmissionSearchResultDto & { existsInListName?: string };

@Component({
  selector: 'app-create-funding-table',
  templateUrl: './create-funding-table.component.html',
  styleUrls: ['./create-funding-table.component.css']
})
export class CreateFundingTableComponent implements OnInit, AfterViewInit, OnDestroy {

  @ViewChild(DataTableDirective, { static: false }) dtElement: DataTableDirective;
  @ViewChild('fullGrantNumberRenderer') fullGrantNumberRenderer: TemplateRef<FullGrantNumberCellRendererComponent>;
  @ViewChild('foaCellRender') foaCellRender: TemplateRef<FoaCellRendererComponent>;
  @ViewChild('nosiCellRender') nosiCellRender: TemplateRef<FoaCellRendererComponent>;
  @ViewChild('pdNameRender') pdNameRender: TemplateRef<NameRenderComponent>;
  @ViewChild('addToListModal') private addToListModalRef: TemplateRef<any>;
  @ViewChild('cancerActivityRenderer') cancerActivityRenderer: TemplateRef<CancerActivityCellRendererComponent>;
  @ViewChild('existsInListRenderer') existsInListRenderer: TemplateRef<any>;

  @Input() grantViewerUrl: string;
  @Input() eGrantsUrl: string;
  @Input() i2eURL: string;
  @Output() firstDraw = new EventEmitter<void>();
  

  dtOptions: any = {};
  dtTrigger: Subject<any> = new Subject<any>();
  isDtInitialized = false;
  showResults = false;
  selectAll = false;
  saveSuccessMessage = '';
  saveToListErrorMessage = '';
  saveRejectedSummaryMessage = '';
  originalAmendmentConflictMessages: string[] = [];
  advancedDocStageRejectionMessages: string[] = [];
  grantList: GrantSearchResultRow[] = [];
  throttle: DatatableThrottle = new DatatableThrottle();
  selectedRows: Map<number, FundingSubmissionSearchResultDto> = new Map();
  private currentPage = 0;
  private pendingRestorePage: number | null = null;
  private pendingRestoreRows: Map<number, FundingSubmissionSearchResultDto> | null = null;
  private pendingRealignFrame: number | null = null;
  private dragScrollBodyEl: HTMLElement | null = null;
  private dragPointerId: number | null = null;
  private dragStartX = 0;
  private dragStartScrollLeft = 0;

  private searchCriteria: FundingSubmissionGrantSearchCriteriaDto = {};
  // FS-2026: retain the latest normalized DataTables sort context so the export request can reproduce
  // the live grid's ordering. Default matches the configured table order (column 1 descending).
  private latestColumns: Column[] = [];
  private latestOrder: Order[] = [{ column: 1, dir: 'desc' }];
  private readonly dragScrollIgnoreSelector = 'a, button, input, select, textarea, label, .select-checkbox';
  private modalRef: NgbModalRef;
  selectedDate = '';
  selectionDateOptions: DropdownOption[] = [];
  private selectionDatesSubscription?: Subscription;

  private readonly onHorizontalDragPointerDown = (event: PointerEvent): void => {
    if (!this.dragScrollBodyEl) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;

    const target = event.target as HTMLElement | null;
    if (target?.closest(this.dragScrollIgnoreSelector)) {
      return;
    }

    this.dragPointerId = event.pointerId;
    this.dragStartX = event.clientX;
    this.dragStartScrollLeft = this.dragScrollBodyEl.scrollLeft;
    this.dragScrollBodyEl.classList.add('dragging');
    this.dragScrollBodyEl.setPointerCapture(event.pointerId);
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
    if (!this.dragScrollBodyEl) return;
    if (this.dragPointerId !== event.pointerId) return;

    this.dragScrollBodyEl.classList.remove('dragging');
    if (this.dragScrollBodyEl.hasPointerCapture(event.pointerId)) {
      this.dragScrollBodyEl.releasePointerCapture(event.pointerId);
    }
    this.dragPointerId = null;
  };

  constructor(
    private FundingSubmissionsService: FundingSubmissionsService,
    private loaderService: LoaderService,
    private propertiesService: AppPropertiesService,
    private logger: NGXLogger,
    private modalService: NgbModal,
    private router: Router,
    private http: HttpClient,
    private dropdownLookupService: FundingSubmDropdownLookupService
  ) {}

  ngOnInit(): void {
    $.fn.DataTable.ext.pager.numbers_length = 5;
  }

  ngAfterViewInit(): void {
    this.dtOptions = {
      pagingType: 'full_numbers',
      pageLength: 100,
      serverSide: true,
      processing: false,
      destroy: true,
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
      ajax: (dataTablesParameters: any, callback) => {
        this.throttle.invoke(this, dataTablesParameters, callback, this.ajaxCall);
      },
      columns: [
        {
          title: '',
          data: 'applId',
          orderable: false,
          width: '20px',
          className: 'all select-checkbox',
          render: () => ''
        },//0
        {
          title: 'Grant Number',
          data: 'grantNumber',
          width: '140px',
          ngTemplateRef: { ref: this.fullGrantNumberRenderer },
          className: 'all'
        }, // 1
        {
          title: 'PI',
          data: 'piName',
          width: '140px',
          defaultContent: '',
          render: (data, type, row) => {
            if (!data) return '';
            // piName is "Lastname, Firstname" — subject should only use the last name
            const piLastName = data.split(',')[0].trim();
            const subject = encodeURIComponent(`${row.grantNumber} - ${piLastName}`);
            return `<a href="mailto:${row.piEmail}?subject=${subject}">${data}</a>`;
          }
        }, // 2
        {
          title: 'Institution',
          data: 'orgName',
          width: '150px',
          defaultContent: ''
        }, // 3
         {
          title: 'PD',
          data: 'pdName',
          width: '150px',
          ngTemplateRef:{ ref: this.pdNameRender }
        }, // 4
        {
          title: 'CA',
          data: 'cancerActivity',
          width: '30px',
          ngTemplateRef: { ref: this.cancerActivityRenderer },
        }, // 5
        {
          title: 'IMPAC II Status',
          data: 'impacStatusDescrip',
          width: '90px',
          defaultContent: '',
        }, // 6
        {
          title: 'Project Title',
          data: 'projectTitle',
          width: '200px',
          defaultContent: ''
        }, // 7
        {
          title: 'DOC',
          data: 'doc',
          width: '40px',
          defaultContent: ''
        }, // 8
        {
          title: 'NCAB',
          data: 'ncabDate',
          width: '50px',
          defaultContent: '',
          render: (data, type) => {
            if (!data) return '';
            const d = new Date(data);
            return isNaN(d.getTime()) ? data : `${d.getMonth() + 1}/${d.getFullYear()}`;
          }
        }, // 9
        {
          title: 'NOFO',
          data: 'nofo',
          width: '50px',
          ngTemplateRef: { ref: this.foaCellRender },
        }, // 10
        {
          title: 'NOSI',
          data: 'nosi',
          width: '40px',
          ngTemplateRef: { ref: this.nosiCellRender },
        }, // 11
        {
          title: 'Pctl',
          data: 'percentile',
          width: '30px',
          defaultContent: '',
          render: (data) => (data != null && data !== '') ? `${data}%` : ''
        }, // 12
        {
          title: 'PriScr',
          data: 'priorityScoreDisplay',
          width: '40px',
          defaultContent: ''
        }, // 13
        {
          title: 'PrevScr',
          data: 'previousScoreDisplay',
          width: '50px',
          defaultContent: ''
        }, // 14
        {
          title: 'PI Req. Total',
          data: 'piRequestedTotal',
          width: '90px',
          defaultContent: '',
          render: (data, type) => {
            if (type === 'display' && data != null) {
              return '$' + Number(data).toLocaleString('en-US');
            }
            return data ?? '';
          }
        }, // 15
        {
          title: 'Exists in List',
          data: 'existsInListName',
          width: '50px',
          defaultContent: '',
          ngTemplateRef: { ref: this.existsInListRenderer },
        }, // 16
        {
          title: 'ESI',
          data: 'esiFlag',
          width: '30px',
          render: (data) => data === true ? 'Y' : data === false ? 'N' : ''
        }, // 17
      ],

      dom: '<"dt-controls dt-top"l<"ms-4"i><"ms-auto"B<"d-inline-block"p>>>rt<"dt-controls"<"me-auto"i>p>',
      buttons: [
        {
          extend: 'excel',
          className: 'btn-excel btn-export-all',
          titleAttr: 'Export',
          text: '</i>Export',
          filename: 'fs-funding-list-grants',
          title: null,
          header: true,
          action: this.exportGrantSearchResults.bind(this),
          exportOptions: { columns: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17] }      
        }
      ],
      order: [[1, 'desc']],
      fixedColumns: {
        left: 3,
      },
     rowCallback: (row: Node, data: any) => {
        this.dtOptions.columns.forEach((column, ind) => {
          if (column.ngTemplateRef) {
            const cell = row.childNodes.item(ind);
            if (cell.childNodes.length > 1) {
              $(cell.childNodes.item(0)).remove();
            }
          }
        });

        const $checkbox = $('.select-checkbox', row);
        $checkbox.off('click');

        if (!this.isRowSelectable(data)) {
          data.selected = false;
          this.selectedRows.delete(data.applId);
          $checkbox.removeClass('selected').addClass('disabled')
            .attr('title', 'Already exists in a list.');
          return;
        }

        $checkbox.removeClass('disabled').removeAttr('title');
        // Restore from Map so selections survive page navigation
        data.selected = this.selectedRows.has(data.applId);
        if (data.selected) {
          $checkbox.addClass('selected');
        } else {
          $checkbox.removeClass('selected');
        }

        $checkbox.on('click', () => {
          const selected = this.toggleRowSelection(data);
          $checkbox.toggleClass('selected', selected);
        });
      },
initComplete: () => {
        setTimeout(() => this.firstDraw.emit());
        // scrollX clones thead into a separate .dataTables_scrollHead table, so the
        // header checkbox click must be delegated off the container (bound once),
        // not off the "thead" node DataTables passes into headerCallback each draw.
        this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
          this.bindHorizontalDragScroll(dt);
          const $container = $(dt.table(0).container());
          $container.off('click.selectAll', 'thead .select-checkbox');
          $container.on('click.selectAll', 'thead .select-checkbox', () => {
            const pageData = dt.rows({ page: 'current' }).data().toArray();
            const nowSelected = this.applySelectAllToggle(pageData);
            $container.find('thead .select-checkbox').toggleClass('selected', nowSelected);
            $container.find('tbody .select-checkbox').not('.disabled').toggleClass('selected', nowSelected);
          });
        });
      },
      headerCallback: (thead: Node, data: any[]) => {
        // Sync both the visible scrollHead clone and the original thead
        this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
          $(dt.table(0).container()).find('thead .select-checkbox')
            .toggleClass('selected', this.allDataSelected(data));
        });
      },
      drawCallback: () => {
        // Defer columns.adjust() so it runs AFTER FixedColumns' own draw.dt.dtfc
        // handler fires. FixedColumns applies position:sticky left-offsets on that
        // handler; if we adjust before it, header cells end up misaligned.
        this.realignDataTableColumns();
        this.dtElement?.dtInstance?.then((dt: DataTables.Api) => {
          this.bindHorizontalDragScroll(dt);
          this.currentPage = dt.page();
          if (dt.rows().count() > 0) {
            (dt as any).button(0).enable();
            $((dt as any).button(0).node()).attr('title', 'Export');
          } else {
            (dt as any).button(0).disable();
            $((dt as any).button(0).node()).attr('title', 'Nothing found in the results table for export.');
          }
          if (this.pendingRestorePage !== null && this.pendingRestorePage > 0) {
            const page = this.pendingRestorePage;
            this.pendingRestorePage = null;
            dt.page(page).draw('page');
          }
        });
      },
    };
    // DataTable is initialized on first search, not here, so that dtOptions
    // is fully propagated via Angular change detection before the directive reads it.
  }

  ngOnDestroy(): void {
    this.selectionDatesSubscription?.unsubscribe();
    if (this.pendingRealignFrame !== null) {
      window.cancelAnimationFrame(this.pendingRealignFrame);
      this.pendingRealignFrame = null;
    }
    this.unbindHorizontalDragScroll();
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
    if (!nextScrollBody) return;
    if (this.dragScrollBodyEl === nextScrollBody) return;

    this.unbindHorizontalDragScroll();
    this.dragScrollBodyEl = nextScrollBody;
    this.dragScrollBodyEl.classList.add('drag-scroll-enabled');
    this.dragScrollBodyEl.addEventListener('pointerdown', this.onHorizontalDragPointerDown);
    this.dragScrollBodyEl.addEventListener('pointermove', this.onHorizontalDragPointerMove);
    this.dragScrollBodyEl.addEventListener('pointerup', this.onHorizontalDragPointerEnd);
    this.dragScrollBodyEl.addEventListener('pointercancel', this.onHorizontalDragPointerEnd);
    this.dragScrollBodyEl.addEventListener('lostpointercapture', this.onHorizontalDragPointerEnd);
  }

  private unbindHorizontalDragScroll(): void {
    if (!this.dragScrollBodyEl) return;

    this.dragScrollBodyEl.classList.remove('dragging');
    this.dragScrollBodyEl.classList.remove('drag-scroll-enabled');
    this.dragScrollBodyEl.removeEventListener('pointerdown', this.onHorizontalDragPointerDown);
    this.dragScrollBodyEl.removeEventListener('pointermove', this.onHorizontalDragPointerMove);
    this.dragScrollBodyEl.removeEventListener('pointerup', this.onHorizontalDragPointerEnd);
    this.dragScrollBodyEl.removeEventListener('pointercancel', this.onHorizontalDragPointerEnd);
    this.dragScrollBodyEl.removeEventListener('lostpointercapture', this.onHorizontalDragPointerEnd);

    this.dragScrollBodyEl = null;
    this.dragPointerId = null;
  }

allDataSelected(data: any[]): boolean {
    const selectableRows = data?.filter(row => this.isRowSelectable(row)) ?? [];
    return selectableRows.length > 0 && selectableRows.every(row => this.selectedRows.has(row.applId));
  }

  private isRowSelectable(row: any): boolean {
    return !row?.checkboxDisabled && !row?.existsInListSelectionDate;
  }

  /**
   * Toggles a single row's selection state and keeps `selectedRows` in sync. Extracted from the
   * row checkbox's click handler (grid-testable seam, Grant Search Results checkbox disable
   * feature, Compass item 10) so the selection bookkeeping can be unit-tested without a live
   * jQuery/DataTables DOM. Returns the row's new `selected` value so the caller can update the
   * checkbox's CSS class.
   */
  private toggleRowSelection(data: any): boolean {
    data.selected = !data.selected;
    if (data.selected) {
      this.selectedRows.set(data.applId, data);
    } else {
      this.selectedRows.delete(data.applId);
    }
    return data.selected;
  }

  /**
   * Toggles select-all for the given current-page rows: selects (or deselects) every row that
   * `isRowSelectable()` allows, ignoring rows already excluded because they're already in another
   * list (`checkboxDisabled`/`existsInListSelectionDate`). Extracted from the header checkbox's
   * click handler (same rationale as `toggleRowSelection()` above) so the "only affects enabled
   * rows on the current page" business rule is directly unit-testable. Returns the new
   * select-all state so the caller can update the header/body checkbox CSS classes.
   */
  private applySelectAllToggle(pageData: any[]): boolean {
    const nowSelected = !this.allDataSelected(pageData);
    for (const d of pageData.filter((row: any) => this.isRowSelectable(row))) {
      d.selected = nowSelected;
      if (nowSelected) {
        this.selectedRows.set(d.applId, d);
      } else {
        this.selectedRows.delete(d.applId);
      }
    }
    return nowSelected;
  }
  clearResults(): void {
    this.showResults = false;
    this.grantList = [];
    this.selectedRows.clear();
    if (this.isDtInitialized) {
      this.dtElement.dtInstance.then((dtInstance: DataTables.Api) => {
        dtInstance.ajax.reload();
      });
    }
  }

  search(criteria: FundingSubmissionGrantSearchCriteriaDto): void {
    this.throttle.reset();
    if (this.pendingRestoreRows !== null) {
      this.selectedRows = this.pendingRestoreRows;
      this.pendingRestoreRows = null;
    } else {
      this.selectedRows.clear();
    }
    this.searchCriteria = criteria;
    this.showResults = true;

    if (this.isDtInitialized) {
      this.dtElement.dtInstance.then((dtInstance: DataTables.Api) => {
        dtInstance.ajax.reload();
      });
    } else {
      this.isDtInitialized = true;
      this.dtTrigger.next(null);
    }
  }

  ajaxCall($this: CreateFundingTableComponent, dataTablesParameters: any, callback: any): void {
    if (!$this.showResults) {
      callback({ recordsTotal: 0, recordsFiltered: 0, data: [] });
      return;
    }
    const normalizeSearch = (s: any) => s ? { ...s, regex: s.regex === true || s.regex === 'true' } : s;

    const columns: Column[] = (dataTablesParameters.columns || []).map((c: any) => ({ ...c, search: normalizeSearch(c.search) }));
    const order: Order[] = dataTablesParameters.order;
    $this.latestColumns = columns;
    $this.latestOrder = order;

    const body: FundingSubmissionGrantSearchCriteriaDto = {
      ...$this.searchCriteria,
      draw: dataTablesParameters.draw,
      columns,
      order,
      start: dataTablesParameters.start,
      length: dataTablesParameters.length,
      search: normalizeSearch(dataTablesParameters.search)
    };

    $this.loaderService.show();
    $this.FundingSubmissionsService.searchGrants(body).subscribe(
      result => {
        $this.grantList = result.data || [];
        callback({
          recordsTotal: result.recordsTotal,
          recordsFiltered: result.recordsFiltered,
          data: result.data
        });
        $this.loaderService.hide();
        setTimeout(() => {
          if ($this.dtElement?.dtInstance) {
            $this.realignDataTableColumns();
          }
        }, 0);
      },
      error => {
        $this.loaderService.hide();
        $this.logger.error('grant search error', error);
        callback({ recordsTotal: 0, recordsFiltered: 0, data: [] });
      }
    );
  }

  addSelectedToList(): void {
    this.selectedDate = '';
    this.selectionDateOptions = [];
    this.saveToListErrorMessage = '';
    this.saveRejectedSummaryMessage = '';
    this.originalAmendmentConflictMessages = [];
    this.advancedDocStageRejectionMessages = [];
    this.modalRef = this.modalService.open(this.addToListModalRef, { size: 'lg', centered: true });
    this.selectionDatesSubscription?.unsubscribe();
    this.selectionDatesSubscription = this.dropdownLookupService.getAddGrantsSelectionDates().subscribe({
      next: (dates: SelectionDateCodeDto[]) => {
        this.selectionDateOptions = dates.map(d => ({ id: d.code, text: d.name || d.description || d.code }));
      },
      error: (err) => {
        this.logger.error('Failed to load Add Grants list names', err);
        this.saveToListErrorMessage = err instanceof HttpErrorResponse
          ? unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'))
          : 'Unable to load available list names. Close and reopen this dialog to try again.';
      }
    });
  }

  cancelModal(): void {
    this.selectionDatesSubscription?.unsubscribe();
    this.saveToListErrorMessage = '';
    this.saveRejectedSummaryMessage = '';
    this.modalRef?.dismiss();
  }

  saveToList(): void {
    this.saveSuccessMessage = '';
    this.saveRejectedSummaryMessage = '';
    this.originalAmendmentConflictMessages = [];
    this.advancedDocStageRejectionMessages = [];
    // Coerce to Number — DataTables can return applId as string at runtime
    const applIds = Array.from(this.selectedRows.keys()).map(id => Number(id));
    const body: FundingSubmissionAddGrantsToListRequestDto = {
      selectionDate: this.selectedDate,
      applIds
    };
    this.logger.debug('addGrantsToList request:', body);
    this.loaderService.show();
    this.FundingSubmissionsService.addGrantsToList(body).subscribe({
      next: (result) => {
        this.loaderService.hide();
        this.logger.debug('addGrantsToList result:', result);
        // Do not retain prior selection after a successful save; returning to this page
        // should start with zero "Grant(s) Added".
        this.saveToListErrorMessage = '';
        this.originalAmendmentConflictMessages = this.getPairConflictMessages(result.originalAmendmentConflicts ?? []);
        // The installed generated client predates this optional response field.
        const extendedResult: FundingSubmissionAddGrantsToListResultDto & { advancedDocStageRejections?: unknown } = result;
        this.advancedDocStageRejectionMessages = this.getAdvancedDocStageMessages(extendedResult.advancedDocStageRejections);
        if (!(result.grantsAdded > 0)) {
          this.saveRejectedSummaryMessage = result.grantsAdded === 0
            ? `0 out of ${this.selectedRows.size} were added to the list.`
            : 'No grants were reported as added to the list.';
          if (result.grantsAlreadyInList > 0) {
            this.saveRejectedSummaryMessage += ` ${result.grantsAlreadyInList} already in the list.`;
          }
          return;
        }
        this.saveSuccessMessage = `Success! ${result.grantsAdded} out of ${this.selectedRows.size} were successfully added to the list.`;
        if (result.grantsAlreadyInList > 0) {
          this.saveSuccessMessage += ` ${result.grantsAlreadyInList} already in the list.`;
        }
        this.selectedRows.clear();
        this.grantList.forEach((row: any) => row.selected = false);
        this.modalRef?.close();

        const targetSelectionCode = result.listCode || this.selectedDate;
        if (targetSelectionCode) {
          this.navigateToList(targetSelectionCode, this.saveSuccessMessage, result.listId);
          return;
        }

        if (result.listId) {
          this.router.navigate(['/funding-submissions/search'], {
            queryParams: { listId: result.listId, from: 'create' },
            state: {
              successMessage: this.saveSuccessMessage,
              originalAmendmentConflictMessages: this.originalAmendmentConflictMessages,
              advancedDocStageRejectionMessages: this.advancedDocStageRejectionMessages
            }
          });
          return;
        }

        this.logger.warn('addGrantsToList returned neither listCode nor listId', result);
      },
      error: (err) => {
        this.loaderService.hide();
        this.logger.error('addGrantsToList error', err?.status, err?.error, body);
        if (err?.status === 400) {
          if (this.isPairConflictError(err.error)) {
            this.saveRejectedSummaryMessage = `0 out of ${this.selectedRows.size} were added to the list.`;
            this.originalAmendmentConflictMessages = this.getPairConflictMessages(err.error.originalAmendmentConflicts);
            this.saveToListErrorMessage = err.error.message;
            return;
          }
          this.saveToListErrorMessage = this.getSaveToListError(err);
          return;
        }
        if (err?.status === 409) {
          this.saveToListErrorMessage =
            'The selected grants could not be added to this list. Please review the list or contact support for assistance.';
          return;
        }

        this.saveToListErrorMessage = '';
        this.modalRef?.dismiss();
      }
    });
  }

  private isPairConflictError(value: unknown): value is FundingSubmissionAddGrantsPairConflictErrorDto {
    return typeof value === 'object' && value !== null
      && 'reasonCode' in value && value.reasonCode === 'ORIGINAL_AMENDMENT_BATCH_CONFLICT'
      && 'grantsAdded' in value && value.grantsAdded === 0
      && 'message' in value && value.message === 'A Funding List must contain at least one grant.'
      && 'originalAmendmentConflicts' in value
      && Array.isArray(value.originalAmendmentConflicts)
      && value.originalAmendmentConflicts.length > 0
      && value.originalAmendmentConflicts.every((pair: unknown) =>
        typeof pair === 'object' && pair !== null
        && 'originalGrantNumber' in pair && typeof pair.originalGrantNumber === 'string'
        && 'amendmentGrantNumber' in pair && typeof pair.amendmentGrantNumber === 'string');
  }

  private getPairConflictMessages(pairs: FundingSubmissionOriginalAmendmentConflictDto[] = []): string[] {
    return pairs.map(pair =>
      'The following applications were not added because an Original and Amendment application for the same grant cannot be included in the same Funding List: '
      + `${pair.originalGrantNumber} and ${pair.amendmentGrantNumber}.`);
  }

  private getAdvancedDocStageMessages(rejections: unknown): string[] {
    if (rejections == null) return [];
    if (!Array.isArray(rejections)) return ['Some grants could not be added because their DOC is in advanced review.'];
    return rejections.map((rejection: unknown) => {
      if (typeof rejection !== 'object' || rejection === null
        || !('applId' in rejection) || typeof rejection.applId !== 'number'
        || !('fullGrantNum' in rejection) || !(typeof rejection.fullGrantNum === 'string' || rejection.fullGrantNum === null)
        || !('reviewStatusCode' in rejection) || typeof rejection.reviewStatusCode !== 'string') {
        return 'A grant could not be added because its DOC is in advanced review.';
      }
      const grant = rejection.fullGrantNum || `Application ID ${rejection.applId}`;
      return `${grant} was not added because its DOC is in review (${rejection.reviewStatusCode}).`;
    });
  }

  private getSaveToListError(error: any): string {
    if (error?.error === 'A Funding List must contain at least one grant.') {
      return error.error;
    }
    return unexpectedErrorMessage(this.propertiesService.getProperty('TECH_SUPPORT_EMAIL'));
  }

  get hasSelectedGrants(): boolean {
    return this.selectedRows.size > 0;
  }

  getState() {
    return {
      selectedRows: new Map(this.selectedRows),
      showResults: this.showResults,
      currentPage: this.currentPage,
      searchCriteria: { ...this.searchCriteria }
    };
  }

  restoreState(selectedRows: Map<number, FundingSubmissionSearchResultDto>, currentPage: number): void {
    this.pendingRestoreRows = new Map(selectedRows);
    this.pendingRestorePage = currentPage > 0 ? currentPage : null;
  }

  navigateToList(selectionDate: string, successMessage?: string, fallbackListId?: number): void {
    const state = successMessage ? {
      successMessage,
      originalAmendmentConflictMessages: [...this.originalAmendmentConflictMessages],
      advancedDocStageRejectionMessages: [...this.advancedDocStageRejectionMessages]
    } : undefined;
    this.FundingSubmissionsService.searchLists({ selectionCode: [selectionDate], start: 0, length: 1 }).subscribe({
      next: (result) => {
        const listId = result.data?.[0]?.listId;
        if (listId) {
          this.router.navigate(['/funding-submissions/search'], {
            queryParams: { listId, from: 'create' },
            state
          });
        } else if (fallbackListId) {
          this.router.navigate(['/funding-submissions/search'], {
            queryParams: { listId: fallbackListId, from: 'create' },
            state
          });
        } else {
          this.logger.warn('No list found for selection date', selectionDate);
        }
      },
      error: (err) => {
        this.logger.error('Failed to find list for selection date', err);
        if (fallbackListId) {
          this.router.navigate(['/funding-submissions/search'], {
            queryParams: { listId: fallbackListId, from: 'create' },
            state
          });
        }
      }
    });
  }

   exportGrantSearchResults() {
    this.logger.debug('Exporting grant search results');
    this.logger.debug(this.searchCriteria);
    this.loaderService.show();
    // FS-2026: reproduce the live grid's sort by sending the current business filters together with
    // the retained normalized columns[] and order[]. The backend resolves each order's columnName
    // from the matching columns[] entry, so both must travel together.
    const body: FundingSubmissionGrantSearchCriteriaDto = {
      ...this.searchCriteria,
      columns: this.latestColumns,
      order: this.latestOrder,
      start: 0,
      length: -1
    };
    this.http.post('/i2efsws/api/v1/funding-submissions/grants/export', body, { responseType: 'arraybuffer' }).subscribe({
      next: (response) => {
        this.loaderService.hide();
        const blob = new Blob([response], { type: 'application/vnd.ms-excel' });
        const url = window.URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.download = 'funding_submissions_grants_result_all.xls';
        anchor.href = url;
        anchor.click();
      },
      error: (error) => {
        this.loaderService.hide();
        this.logger.error('Grant search export failed', error);
      }
    });
  }
}
