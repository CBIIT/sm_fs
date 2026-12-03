import { CommonModule } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgbCollapseModule } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';
import { FundingSubmissionComponent } from './funding-submission.component';

describe('FundingSubmissionComponent', () => {
  let fixture: ComponentFixture<FundingSubmissionComponent>;
  let component: FundingSubmissionComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      declarations: [FundingSubmissionComponent],
      imports: [CommonModule, NgbCollapseModule],
      providers: [{ provide: NGXLogger, useValue: jasmine.createSpyObj('NGXLogger', ['debug']) }]
    }).compileComponents();
    fixture = TestBed.createComponent(FundingSubmissionComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  function cellValues(): string[] {
    return Array.from(fixture.nativeElement.querySelectorAll('tbody td') as NodeListOf<HTMLTableCellElement>)
      .map(cell => cell.textContent.trim());
  }

  it('renders the seven columns and sample values from the design', () => {
    expect(fixture.nativeElement.querySelectorAll('thead th').length).toBe(7);
    expect(cellValues()).toEqual([
      'Pay', 'Approved by Mary Jones on 10/25/2026', '17% Cut', '$501,000', '5', 'DOC', 'MYF'
    ]);
  });

  it('toggles the collapsed state and accessible label', () => {
    const button = fixture.nativeElement.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-expanded')).toBe('true');
    button.click();
    fixture.detectChanges();
    expect(component.collapsed).toBeTrue();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('Show funding submissions');
    button.click();
    fixture.detectChanges();
    expect(component.collapsed).toBeFalse();
    expect(button.getAttribute('aria-label')).toBe('Hide funding submissions');
  });

  it('uses supplied data and preserves zero values', () => {
    fixture.componentRef.setInput('submission', {
      docDecision: 'Do Not Pay', docRecommendedReductionPct: 0, docRecommendedAmount: 0, docPriority: 0
    });
    fixture.detectChanges();
    expect(cellValues()).toEqual(['Do Not Pay', 'None', '0% Cut', '$0', '0', 'None', 'None']);
  });

  it('shows missing fields without retaining sample values', () => {
    fixture.componentRef.setInput('submission', {});
    fixture.detectChanges();
    expect(cellValues()).toEqual(Array(7).fill('None'));
  });
});