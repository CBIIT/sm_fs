import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ProjectedCanRendererComponent } from './projected-can-renderer.component';
import { AppTestingModule } from '../../testing/app-testing.module';
import { GrantCostPayload } from '../service/grant-cost-payload';

describe('ProjectedCanRendererComponent', () => {
  let component: ProjectedCanRendererComponent;
  let fixture: ComponentFixture<ProjectedCanRendererComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ AppTestingModule ],
      declarations: [ ProjectedCanRendererComponent ]
    })
    .compileComponents();
  });

  beforeEach(() => {
    fixture = TestBed.createComponent(ProjectedCanRendererComponent);
    component = fixture.componentInstance;
    component.g = {} as GrantCostPayload;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
