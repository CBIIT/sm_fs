import { ComponentFixture, fakeAsync, flush, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router } from '@angular/router';
import { NgbAlertModule, NgbModal, NgbModalConfig, NgbModalModule, NgbTooltip, NgbTooltipModule } from '@ng-bootstrap/ng-bootstrap';
import { NGXLogger } from 'ngx-logger';
import { FullGrantNumberCellRendererComponent } from './full-grant-number-cell-renderer.component';

describe('FullGrantNumberCellRendererComponent recused institution icon', () => {
  let fixture: ComponentFixture<FullGrantNumberCellRendererComponent>;
  let component: FullGrantNumberCellRendererComponent;
  let router: jasmine.SpyObj<Router>;

  beforeEach(async () => {
    router = jasmine.createSpyObj('Router', ['navigate']);
    router.navigate.and.returnValue(Promise.resolve(true));
    await TestBed.configureTestingModule({
      declarations: [FullGrantNumberCellRendererComponent],
      imports: [NgbTooltipModule, NgbModalModule, NgbAlertModule],
      providers: [
        { provide: Router, useValue: router },
        { provide: NGXLogger, useValue: jasmine.createSpyObj('NGXLogger', ['error']) }
      ]
    }).compileComponents();
    TestBed.inject(NgbModalConfig).animation = false;
    fixture = TestBed.createComponent(FullGrantNumberCellRendererComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    TestBed.inject(NgbModal).dismissAll();
    fixture.destroy();
  });

  describe('funding document confirmation', () => {
    function openConfirmation(): MouseEvent {
      component.data = { applId: 100, grantNumber: '1R01CA123456-01' };
      fixture.detectChanges();
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      fixture.nativeElement.querySelector('[aria-label="View Funding Document"]').dispatchEvent(event);
      fixture.detectChanges();
      return event;
    }

    it('shows the required message without navigating or discarding edits', fakeAsync(() => {
      const confirmed = spyOn(component.fundingDocumentNavigationConfirmed, 'emit');
      const event = openConfirmation();
      expect(event.defaultPrevented).toBeTrue();
      expect(document.querySelector('.modal-title').textContent.trim()).toBe('WARNING!');
      expect(document.querySelector('.modal-header .btn-close')).toBeNull();
      expect(document.querySelector('.modal-footer.d-flex.justify-content-center')).not.toBeNull();
      expect(document.querySelectorAll('.modal-footer button.mx-5').length).toBe(2);
      expect(document.querySelector('.modal-body .alert-warning')).not.toBeNull();
      expect(document.querySelector('.modal-body .btn-close')).toBeNull();
      expect(document.querySelector('.modal-body').textContent.trim()).toBe(
        'You are about to leave this page to go to the Grants sub-tab of Funding Selections. Any unsaved changes will be lost. Do you want to continue?'
      );
      const labels = Array.from(document.querySelectorAll('.modal-footer button')).map(button => button.textContent.trim());
      expect(labels).toEqual(['Cancel', 'Ok, proceed']);
      expect(router.navigate).not.toHaveBeenCalled();
      expect(confirmed).not.toHaveBeenCalled();
      TestBed.inject(NgbModal).dismissAll();
      flush();
    }));

    it('discards edits before navigating to the immediate grant search on confirmation', fakeAsync(() => {
      const confirmed = spyOn(component.fundingDocumentNavigationConfirmed, 'emit');
      router.navigate.and.callFake(() => {
        expect(confirmed).toHaveBeenCalledTimes(1);
        return Promise.resolve(true);
      });
      openConfirmation();
      (document.querySelector('.modal-footer .btn-primary') as HTMLButtonElement).click();
      flush();
      expect(router.navigate).toHaveBeenCalledOnceWith(['/search/immediate'], {
        queryParams: { grantNum: '1R01CA123456-01' }
      });
      expect(document.querySelector('ngb-modal-window')).toBeNull();
    }));

    for (const selector of ['.modal-footer .btn-outline-secondary']) {
      it(`keeps edits and stays on the page when dismissed using ${selector}`, fakeAsync(() => {
        const confirmed = spyOn(component.fundingDocumentNavigationConfirmed, 'emit');
        openConfirmation();
        (document.querySelector(selector) as HTMLButtonElement).click();
        flush();
        expect(confirmed).not.toHaveBeenCalled();
        expect(router.navigate).not.toHaveBeenCalled();
        expect(document.querySelector('ngb-modal-window')).toBeNull();
      }));
    }

    it('dismisses its modal without navigation when the renderer is destroyed', fakeAsync(() => {
      openConfirmation();
      fixture.destroy();
      flush();
      expect(document.querySelector('ngb-modal-window')).toBeNull();
      expect(router.navigate).not.toHaveBeenCalled();
    }));
  });

  for (const recusedFlag of [true, false, null, undefined]) {
    it(`renders the correct institution icon for recusedFlag ${recusedFlag}`, async () => {
      component.data = { applId: 100, grantNumber: '1R01CA123456-01', recusedFlag };
      fixture.detectChanges();

      const image = fixture.nativeElement.querySelector('img[src="images/institution-recused.svg"]') as HTMLImageElement;
      const standardIcon = fixture.nativeElement.querySelector('.fa-university');
      if (recusedFlag === true) {
        expect(image).not.toBeNull();
        await image.decode();
        expect(image.naturalWidth).toBe(18);
        expect(image.naturalHeight).toBe(16);
        expect(image.width).toBe(18);
        expect(image.height).toBe(16);
        expect(image.alt).toBe('Recused institution');
        expect(standardIcon).toBeNull();
      } else {
        expect(image).toBeNull();
        expect(standardIcon).not.toBeNull();
      }
    });
  }

  it('preserves the institution tooltip and prevents navigation for the SVG icon', () => {
    component.data = { grantNumber: '1R01CA123456-01', institution: 'Example University', recusedFlag: true };
    fixture.detectChanges();
    const anchor = fixture.debugElement.query(By.css('img')).parent;
    expect(anchor.injector.get(NgbTooltip).ngbTooltip).toBe('Example University (Recused)');
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    anchor.nativeElement.dispatchEvent(event);
    expect(event.defaultPrevented).toBeTrue();
  });

  describe('recused institution tooltip', () => {
    const cases = [
      { data: { orgName: ' Example University ', institutionCity: ' Bethesda ', institutionState: ' MD ' }, expected: 'Example University\nBethesda, MD (Recused)' },
      { data: { institution: 'Example University' }, expected: 'Example University (Recused)' },
      { data: { institutionCity: 'Bethesda', institutionState: 'MD' }, expected: 'Bethesda, MD (Recused)' },
      { data: {}, expected: 'View Grantee Institution. (Recused)' }
    ];

    for (const { data, expected } of cases) {
      it(`builds "${expected}" for a recused grant`, () => {
        component.data = { ...data, grantNumber: '1R01CA123456-01', recusedFlag: true };
        fixture.detectChanges();
        expect(component.instituteTooltip).toBe(expected);
        const tooltips = fixture.debugElement.queryAll(By.directive(NgbTooltip))
          .map(element => element.injector.get(NgbTooltip).ngbTooltip);
        expect(tooltips).toContain(expected);
      });
    }

    for (const recusedFlag of [false, null, undefined, 'true', 1]) {
      it(`does not append Recused for ${String(recusedFlag)} (${typeof recusedFlag})`, () => {
        component.data = { institution: 'Example University', institutionCity: 'Bethesda', institutionState: 'MD', recusedFlag };
        expect(component.instituteTooltip).toBe('Example University\nBethesda, MD');
      });
    }
  });

  it('keeps the fullGrantNum institution icon unchanged', () => {
    component.data = { fullGrantNum: '1R01CA123456-01', recusedFlag: true };
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(fixture.nativeElement.querySelector('.fa-university')).not.toBeNull();
  });
});