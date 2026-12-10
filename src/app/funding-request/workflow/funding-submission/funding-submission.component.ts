import { Component, Input, OnChanges, OnDestroy } from '@angular/core';
import { NGXLogger } from 'ngx-logger';
import { Subscription } from 'rxjs';
import { FundingSubmissionListGrantDto, FundingSubmissionsService } from '@cbiit/i2efsws-lib';
import { formatNciDecision } from '../../../utils/funding-submission-format';

@Component({
  selector: 'app-funding-submission',
  templateUrl: './funding-submission.component.html',
  styleUrls: ['./funding-submission.component.css']
})
export class FundingSubmissionComponent implements OnChanges, OnDestroy {
  @Input() applId: number;
  submissions: FundingSubmissionListGrantDto[] = [];
  readonly emptySubmissionRows: FundingSubmissionListGrantDto[] = [{}];
  collapsed = false;
  loading = false;
  private loadSubscription: Subscription;

  constructor(private fundingSubmissionsService: FundingSubmissionsService,
              private logger: NGXLogger) { }

  ngOnChanges(): void {
    this.loadSubmissions();
  }

  loadSubmissions(): void {
    if (this.loadSubscription && !this.loadSubscription.closed) {
      this.loadSubscription.unsubscribe();
    }
    this.submissions = [];
    this.loading = false;
    this.loading = true;
    this.loadSubscription = this.fundingSubmissionsService.getPfrListGrants([this.applId]).subscribe({
      next: submissions => {
        this.submissions = submissions ?? [];
        this.loading = false;
      },
      error: error => {
        this.loading = false;
        this.logger.error('Failed to load PFR funding submissions', error, { applId: this.applId });
      }
    });
  }

  nciDecision(submission: FundingSubmissionListGrantDto): string {
    return formatNciDecision(submission);
  }

  ngOnDestroy(): void {
    if (this.loadSubscription && !this.loadSubscription.closed) {
      this.loadSubscription.unsubscribe();
    }
  }
}