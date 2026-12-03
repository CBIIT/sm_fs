import { Component, Input } from '@angular/core';
import { NGXLogger } from 'ngx-logger';
import { FundingSubmissionListGrantDto } from '@cbiit/i2efsws-lib';
import { formatNciDecision } from '../../../utils/funding-submission-format';

@Component({
  selector: 'app-funding-submission',
  templateUrl: './funding-submission.component.html',
  styleUrls: ['./funding-submission.component.css']
})
export class FundingSubmissionComponent {
  @Input() submission: FundingSubmissionListGrantDto = {
    docDecision: 'Pay',
    nciDecision: 'Approve',
    nciDecisionByName: 'Mary Jones',
    nciDecisionDate: new Date(2026, 9, 25),
    docRecommendedReductionPct: 17,
    docRecommendedAmount: 501000,
    docPriority: 5,
    docNciSelectionName: 'DOC',
    annualOrMyf: 'MYF'
  };

  collapsed = false;

  constructor(private logger: NGXLogger) { }

  get nciDecision(): string {
    return formatNciDecision(this.submission) || 'None';
  }
}