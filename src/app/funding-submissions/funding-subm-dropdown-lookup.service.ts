import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map, shareReplay } from 'rxjs/operators';
import { DropdownOption } from '../shared/dropdown-option';
import { SelectionDateCodeDto } from '@cbiit/i2efsws-lib';

/** Raw JSON shape returned by the backend lookup endpoints (mirrors SelectionDateCodeDto). */
interface LookupCodeDto {
  code: string;
  name: string;
  description?: string;
}

export function mapLookupOptions(rows: Array<{ code?: string; name?: string }>): DropdownOption[] {
  return rows.map(row => ({ id: row.code, text: row.name } as DropdownOption));
}


/**
 * Response row shape for the dropdown lookup endpoints added for Individual/Bulk Edit dropdown
 * consistency. Mirrors `@cbiit/i2efsws-lib`'s generated `SelectionDateCodeDto`
 * (`code`/`name`/`description`) — these endpoints predate the generated client's coverage, so
 * this service calls the backend base path directly via `HttpClient`, matching the existing
 * precedent in `document.service.ts` for endpoints not (yet) covered by the generated client.
 *
 * <p><b>Backing data source:</b> {@code getBudgetCategories()}, {@code getDocNciSelections()},
 * and {@code getAnnualOrMyfOptions()} are backed by real, DBA-provided lookup tables
 * ({@code FUNDING_SUBM_BUD_CAT_CODES_T}/{@code FUNDING_SUBM_DOC_NCI_SEL_CODES_T}/
 * {@code FUNDING_SUBM_MYF_AF_CODES_T} respectively, via `sm_i2e_fs_ws`'s
 * `FundingSubmissionsServiceImpl`). {@code getDocDecisions()} and
 * {@code getAnnualFundingR01Options()} remain mock/placeholder data
 * ({@code FundingSubmDropdownLookupConstants} in `sm_i2e_fs_ws`) because no corresponding lookup
 * table exists in the schema for DOC Decision or 2Yr R01 — this is a schema
 * gap, not an oversight. Once the generated client covers these endpoints, this service can be
 * removed in favor of `FundingSubmissionsService`.</p>
 */
@Injectable({
  providedIn: 'root'
})
export class FundingSubmDropdownLookupService {

  private readonly basePath = '/i2efsws/api/v1/funding-submissions';

  private budgetCategories$: Observable<DropdownOption[]>;
  private docDecisions$: Observable<DropdownOption[]>;
  private docNciSelections$: Observable<DropdownOption[]>;
  private annualFundingR01Options$: Observable<DropdownOption[]>;
  private annualOrMyfOptions$: Observable<DropdownOption[]>;

  constructor(private http: HttpClient) {}

  getAddGrantsSelectionDates(): Observable<SelectionDateCodeDto[]> {
    return this.http.get<SelectionDateCodeDto[]>(`${this.basePath}/selection-dates/add-grants`);
  }

  getBudgetCategories(): Observable<DropdownOption[]> {
    if (!this.budgetCategories$) {
      this.budgetCategories$ = this.fetchAsDropdownOptions(`${this.basePath}/budget-categories`);
    }
    return this.budgetCategories$;
  }

  getDocDecisions(): Observable<DropdownOption[]> {
    if (!this.docDecisions$) {
      this.docDecisions$ = this.fetchAsDropdownOptions(`${this.basePath}/doc-decisions`);
    }
    return this.docDecisions$;
  }

  getDocNciSelections(): Observable<DropdownOption[]> {
    if (!this.docNciSelections$) {
      this.docNciSelections$ = this.fetchAsDropdownOptions(`${this.basePath}/doc-nci-selections`);
    }
    return this.docNciSelections$;
  }

  getAnnualFundingR01Options(): Observable<DropdownOption[]> {
    if (!this.annualFundingR01Options$) {
      this.annualFundingR01Options$ = this.fetchAsDropdownOptions(`${this.basePath}/annual-funding-r01-options`);
    }
    return this.annualFundingR01Options$;
  }

  getAnnualOrMyfOptions(): Observable<DropdownOption[]> {
    if (!this.annualOrMyfOptions$) {
      this.annualOrMyfOptions$ = this.fetchAsDropdownOptions(`${this.basePath}/annual-or-myf-options`);
    }
    return this.annualOrMyfOptions$;
  }

  private fetchAsDropdownOptions(url: string): Observable<DropdownOption[]> {
    return this.http.get<LookupCodeDto[]>(url).pipe(
      map(mapLookupOptions),
      // Cache per lookup for the app's lifetime — shared across Individual Edit and Bulk Edit
      // so both screens issue only one HTTP call per lookup, not one each.
      shareReplay(1)
    );
  }
}
