import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FundingSourcesNamesComponent } from './funding-sources-names.component';
import { AppTestingModule } from '../testing/app-testing.module';

describe('FundingSourcesNamesComponent', () => {
  let component: FundingSourcesNamesComponent;
  let fixture: ComponentFixture<FundingSourcesNamesComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      declarations: [ FundingSourcesNamesComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(FundingSourcesNamesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
