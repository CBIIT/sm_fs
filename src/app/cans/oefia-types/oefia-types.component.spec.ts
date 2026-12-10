import { ComponentFixture, TestBed } from '@angular/core/testing';

import { OefiaTypesComponent } from './oefia-types.component';
import { AppTestingModule } from '../../testing/app-testing.module';

describe('OefiaTypesComponent', () => {
  let component: OefiaTypesComponent;
  let fixture: ComponentFixture<OefiaTypesComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      declarations: [ OefiaTypesComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(OefiaTypesComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
