import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ProjectedCanComponent } from './projected-can.component';
import { AppTestingModule } from '../../testing/app-testing.module';

describe('ProjectedCanComponent', () => {
  let component: ProjectedCanComponent;
  let fixture: ComponentFixture<ProjectedCanComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      declarations: [ ProjectedCanComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(ProjectedCanComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
