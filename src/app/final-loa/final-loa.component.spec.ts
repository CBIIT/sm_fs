import { ComponentFixture, TestBed } from '@angular/core/testing';

import { FinalLoaComponent } from './final-loa.component';
import { AppTestingModule } from '../testing/app-testing.module';
import { NgForm } from '@angular/forms';

describe('FinalLoaComponent', () => {
  let component: FinalLoaComponent;
  let fixture: ComponentFixture<FinalLoaComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      providers: [ { provide: NgForm, useValue: new NgForm([], []) } ],
      declarations: [ FinalLoaComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(FinalLoaComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
