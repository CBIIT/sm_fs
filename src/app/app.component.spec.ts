import { TestBed } from '@angular/core/testing';
import { MsalBroadcastService } from '@azure/msal-angular';
import { NEVER } from 'rxjs';
import { AppComponent } from './app.component';
import { AppTestingModule } from './testing/app-testing.module';

describe('AppComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        AppTestingModule
      ],
      declarations: [
        AppComponent
      ],
      providers: [
        { provide: MsalBroadcastService, useValue: { inProgress$: NEVER } }
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it(`should have as title 'Funding Selections'`, () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app.title).toEqual('Funding Selections');
  });
});