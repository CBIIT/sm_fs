export interface DropdownOption {
  id: string;
  text: string;
  disabled?: boolean;
  children?: DropdownOption[];
  additional?: any;
}