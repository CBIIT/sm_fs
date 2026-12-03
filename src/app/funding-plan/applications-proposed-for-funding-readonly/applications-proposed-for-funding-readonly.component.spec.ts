import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AppTestingModule } from '../../testing/app-testing.module';
import { PlanModel } from '../../model/plan/plan-model';

import {
  ApplicationsProposedForFundingReadonlyComponent
} from './applications-proposed-for-funding-readonly.component';

describe('ApplicationsProposedForFundingReadonlyComponent', () => {
  let component: ApplicationsProposedForFundingReadonlyComponent;
  let fixture: ComponentFixture<ApplicationsProposedForFundingReadonlyComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      declarations: [ ApplicationsProposedForFundingReadonlyComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(ApplicationsProposedForFundingReadonlyComponent);
    component = fixture.componentInstance;
    TestBed.inject(PlanModel).fundingPlanDto = { fpFinancialInformation: { fundingPlanFundsSources: [] } };
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
