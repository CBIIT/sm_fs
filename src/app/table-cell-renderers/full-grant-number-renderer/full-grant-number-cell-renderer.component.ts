import { Component, EventEmitter, Input, OnDestroy, OnInit, Output, TemplateRef } from '@angular/core';
import { Router } from '@angular/router';
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';

@Component({
  selector: 'app-full-grant-number-cell-renderer',
  templateUrl: './full-grant-number-cell-renderer.component.html',
  styleUrls: ['./full-grant-number-cell-renderer.component.css']
})
export class FullGrantNumberCellRendererComponent implements OnInit, OnDestroy {
  instituteTooltip = 'View Grantee Institution.';
  @Output() fundingDocumentNavigationConfirmed = new EventEmitter<void>();

  private documentModalRef: NgbModalRef;

  constructor(private modalService: NgbModal,
              private router: Router,
              private logger: NGXLogger) { }

  ngOnInit(): void {
  }

  confirmViewFundingDocument(event: Event, template: TemplateRef<unknown>): void {
    event.preventDefault();
    event.stopPropagation();
    const grantNumber = this.data?.grantNumber;
    if (!grantNumber || this.documentModalRef) {
      return;
    }

    this.documentModalRef = this.modalService.open(template, {
      centered: true,
      ariaLabelledBy: 'funding-document-confirmation-title'
    });
    this.documentModalRef.result.then(confirmed => {
      this.documentModalRef = null;
      if (confirmed === true) {
        this.fundingDocumentNavigationConfirmed.emit();
        this.router.navigate(['/search/immediate'], { queryParams: { grantNum: grantNumber } })
          .catch(error => this.logger.error('Failed to navigate to grant funding documents', error));
      }
    }, () => {
      this.documentModalRef = null;
    });
  }

  ngOnDestroy(): void {
    this.documentModalRef?.dismiss();
  }

  private _data : any = {}
  private _minScore : number = -1
  private _maxScore : number = -1

  get data() : any { return this._data }
  get minScore() : number { return this._minScore}
  get maxScore() : number { return this._maxScore}

  @Input()
  eGrantsUrl=""

  @Input()
  grantViewerUrl=""

  @Input()
  i2eURL=""

  @Input()
  set data(value: any) {
    this._data = value;
    this.instituteTooltip = this.buildInstituteTooltip();
    if (this.data && this._minScore >= 0 && this._maxScore >= 0) {
      this.skip = this.isSkip();
      this.exception = this.isException();
    }
  }

  @Input()
  set minScore(value: number) {
    this._minScore = value;
    if (this.data && this._minScore >= 0 && this._maxScore >= 0) {
      this.skip = this.isSkip();
      this.exception = this.isException();
    }
  }

  @Input()
  set maxScore(value: number) {
    this._maxScore = value;
    if (this.data && this._minScore >= 0 && this._maxScore >= 0) {
      this.skip = this.isSkip();
      this.exception = this.isException();
    }
  }

  skip: boolean = false;
  exception: boolean = false;

  private isSkip() {
    return (!this.data.selected && this.data.priorityScoreNum &&
             this.data.priorityScoreNum >= this.minScore && this.data.priorityScoreNum <= this.maxScore);
  }

  private isException() {
    return (this.data.selected && this.data.priorityScoreNum &&
            this.data.priorityScoreNum > this.maxScore);
  }

  private buildInstituteTooltip(): string {
    const orgName = (this.data?.orgName ?? this.data?.institution)?.trim();
    const city = this.data?.institutionCity?.trim();
    const state = this.data?.institutionState?.trim();
    const recusedSuffix = (this.data?.recusedFlag === true || this.data?.recused == 'Y') ? ' (Recused)' : '';

    if (!orgName && !city && !state) {
      return `View Grantee Institution.${recusedSuffix}`;
    }

    const location = [city, state].filter((part: string | undefined) => !!part).join(', ');
    const tooltip = location ? `${orgName ?? ''}\n${location}`.trim() : orgName ?? 'View Grantee Institution.';
    return `${tooltip}${recusedSuffix}`;
  }
}
