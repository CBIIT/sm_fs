import { ComponentFixture, TestBed } from '@angular/core/testing';

import { NewInvestigatorComponent } from './new-investigator.component';
import { AppTestingModule } from '../testing/app-testing.module';

describe('NewInvestigatorComponent', () => {
  let component: NewInvestigatorComponent;
  let fixture: ComponentFixture<NewInvestigatorComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      declarations: [ NewInvestigatorComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(NewInvestigatorComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
