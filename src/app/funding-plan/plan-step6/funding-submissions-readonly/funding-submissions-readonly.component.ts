import { AfterViewInit, Component, Input, OnChanges, OnDestroy, OnInit, TemplateRef, ViewChild } from '@angular/core';
import { DataTableDirective } from 'angular-datatables';
import { NGXLogger } from 'ngx-logger';
import { Subject } from 'rxjs';
import { AppPropertiesService } from '@cbiit/i2ecui-lib';
import { FundingSubmissionListGrantDto } from '@cbiit/i2efsws-lib';
import { PlanModel } from '../../../model/plan/plan-model';
import { formatNciDecision } from '../../../utils/funding-submission-format';

@Component({
  selector: 'app-funding-submissions-readonly',
  templateUrl: './funding-submissions-readonly.component.html',
  styleUrls: ['./funding-submissions-readonly.component.css']
})
export class FundingSubmissionsReadonlyComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy {
  @Input() grants: FundingSubmissionListGrantDto[] | null = null;
  @ViewChild(DataTableDirective) dtElement: DataTableDirective;
  @ViewChild('fullGrantNumberRenderer') fullGrantNumberRenderer: TemplateRef<unknown>;
  @ViewChild('submissionValueRenderer') submissionValueRenderer: TemplateRef<unknown>;

  dtOptions: any = {};
  dtTrigger = new Subject<any>();
  collapsed = false;
  grantViewerUrl = '';
  eGrantsUrl = '';
  i2eURL = '';

  private planGrants: FundingSubmissionListGrantDto[] = [];
  private initialized = false;
  private destroyed = false;
  private readonly currencyFormatter = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: 0
  });

  constructor(
    private planModel: PlanModel,
    private propertiesService: AppPropertiesService,
    private logger: NGXLogger
  ) { }

  ngOnInit(): void {
    this.grantViewerUrl = this.propertiesService.getProperty('GRANT_VIEWER_URL');
    this.eGrantsUrl = this.propertiesService.getProperty('EGRANTS_URL');
    this.i2eURL = (this.propertiesService.getProperty('I2EWEB_URL') || '').trim();
    this.planGrants = this.planModel.allGrants.filter(grant => grant.selected).map(grant => ({
      applId: grant.applId,
      grantNumber: grant.fullGrantNum,
      institution: grant.orgName,
      institutionCity: grant.institutionCity,
      institutionState: grant.institutionState
    }));
  }

  ngAfterViewInit(): void {
    this.dtOptions = {
      paging: false,
      searching: false,
      ordering: false,
      info: false,
      autoWidth: false,
      scrollX: true,
      dom: 't',
      language: { emptyTable: 'No funding submissions available.' },
      ajax: (_params: unknown, callback: (result: { data: FundingSubmissionListGrantDto[] }) => void) => {
        callback({ data: this.grants ?? this.planGrants });
      },
      columns: [
        {
          title: 'Grant Number', data: 'grantNumber', width: '22%', defaultContent: '',
          render: () => '',
          ngTemplateRef: { ref: this.fullGrantNumberRenderer }
        },
        this.valueColumn('DOC Decision', 'docDecision', '9%'),
        this.valueColumn('NCI Director Decision', 'nciDecision', '15%'),
        this.valueColumn('DOC % Red', 'docRecommendedReductionPct', '8%'),
        this.valueColumn('DOC Rec $', 'docRecommendedAmount', '8%'),
        this.valueColumn('DOC Priority', 'docPriority', '8%'),
        this.valueColumn('DOC / NCI Decision', 'docNciSelectionName', '22%'),
        this.valueColumn('Annual/MYF', 'annualOrMyfName', '8%')
      ]
    };

    setTimeout(() => {
      if (!this.destroyed) {
        this.initialized = true;
        this.dtTrigger.next(null);
      }
    });
  }

  ngOnChanges(): void {
    if (this.initialized) {
      this.dtElement?.dtInstance?.then(table => {
        if (!this.destroyed) {
          table.destroy();
          this.dtTrigger.next(null);
        }
      }).catch(error => this.logger.error('Failed to refresh funding submissions table', error));
    }
  }

  adjustColumns(): void {
    this.dtElement?.dtInstance?.then(table => {
      if (!this.destroyed) {
        table.columns.adjust();
      }
    });
  }

  displayValue(grant: FundingSubmissionListGrantDto, field: keyof FundingSubmissionListGrantDto): string {
    if (field === 'nciDecision') {
      return formatNciDecision(grant) || 'None';
    }
    if (field === 'docNciSelectionName') {
      return grant.docNciSelectionName || grant.docNciSelection || 'None';
    }
    if (field === 'annualOrMyfName') {
      return grant.annualOrMyfName || grant.annualOrMyf || 'None';
    }

    const value = grant[field];
    if (value == null || value === '') {
      return 'None';
    }
    if (field === 'docRecommendedAmount') {
      return this.currencyFormatter.format(Number(value));
    }
    if (field === 'docRecommendedReductionPct') {
      return `${value}% Cut`;
    }
    return String(value);
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.dtTrigger && !this.dtTrigger.closed) {
      this.dtTrigger.unsubscribe();
    }
  }

  private valueColumn(title: string, field: keyof FundingSubmissionListGrantDto, width: string): any {
    return {
      title, data: field, width, defaultContent: '',
      render: () => '',
      ngTemplateRef: {
        ref: this.submissionValueRenderer,
        context: { field }
      }
    };
  }
}