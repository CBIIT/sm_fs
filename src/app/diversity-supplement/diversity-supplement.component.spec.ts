import { ComponentFixture, TestBed } from '@angular/core/testing';

import { DiversitySupplementComponent } from './diversity-supplement.component';
import { AppTestingModule } from '../testing/app-testing.module';
import { NgForm } from '@angular/forms';

describe('DiversitySupplementComponent', () => {
  let component: DiversitySupplementComponent;
  let fixture: ComponentFixture<DiversitySupplementComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      providers: [ { provide: NgForm, useValue: new NgForm([], []) } ],
      declarations: [ DiversitySupplementComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(DiversitySupplementComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
