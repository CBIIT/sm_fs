import { ComponentFixture, TestBed } from '@angular/core/testing';

import { RecommendedFutureYearsComponent } from './recommended-future-years.component';
import { AppTestingModule } from '../../testing/app-testing.module';
import { NgForm } from '@angular/forms';

describe('RecommendedFutureYearsComponent', () => {
  let component: RecommendedFutureYearsComponent;
  let fixture: ComponentFixture<RecommendedFutureYearsComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      providers: [ { provide: NgForm, useValue: new NgForm([], []) } ],
      declarations: [ RecommendedFutureYearsComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(RecommendedFutureYearsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
