import { ComponentFixture, TestBed } from '@angular/core/testing';

import { NextScheduledApproversRequestComponent } from './next-scheduled-approvers-request.component';
import { AppTestingModule } from '../testing/app-testing.module';

describe('ManageScheduledApproversRequestComponent', () => {
  let component: NextScheduledApproversRequestComponent;
  let fixture: ComponentFixture<NextScheduledApproversRequestComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      declarations: [ NextScheduledApproversRequestComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(NextScheduledApproversRequestComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
