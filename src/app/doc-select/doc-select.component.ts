import { Component, EventEmitter, Input, OnInit, Output } from "@angular/core";
import { ControlContainer, NgForm } from "@angular/forms";
import { LookupsControllerService } from "@cbiit/i2ecommonws-lib";
import { NGXLogger } from "ngx-logger";

@Component({
  selector: 'app-doc-select',
  templateUrl: './doc-select.component.html',
  styleUrls: ['./doc-select.component.css'],
  viewProviders: [{ provide: ControlContainer, useExisting: NgForm }],
})
export class DocSelectComponent implements OnInit {

  @Input() label = 'Division/Office/Center (DOC)';
  @Input() name = 'doc';
  @Input() maxSelection = -1;

  public docs: any[] = [];

  @Input()
  get selectedValue(): string[] {
    return this._selectedValue;
  }

  @Output() selectedValueChange = new EventEmitter<string[]>();

  set selectedValue(value: string[]) {
    this._selectedValue = value;
    this.selectedValueChange.emit(value);
  }

  private _selectedValue: string[] = [];

  get dropdownValue(): string | string[] {
    const value = this.selectedValue;
    return Number(this.maxSelection) === 1
      ? (Array.isArray(value) ? value[0] ?? null : value)
      : (Array.isArray(value) ? value : value ? [value] : []);
  }

  constructor(private lookupsControllerService: LookupsControllerService, private logger: NGXLogger) {
  }

  ngOnInit(): void {
    this.lookupsControllerService.getNciDocs().subscribe(
      result => {
        this.docs = result;
      },
      error => {
        this.logger.error('Error when calling getNciDocs ', error);
      });
  }

  isSelected(value: string): boolean {
    return (this._selectedValue && this._selectedValue.indexOf(value) > -1);
  }
}
