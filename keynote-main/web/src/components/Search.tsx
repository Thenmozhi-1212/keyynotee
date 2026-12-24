import { forwardRef, type InputHTMLAttributes, type CSSProperties } from 'react';
import { Icon } from './Icon';

interface Props extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  boxStyle?: CSSProperties;
}

export const Search = forwardRef<HTMLInputElement, Props>(function Search({ label, boxStyle, className, ...rest }, ref) {
  return (
    <div className="search" style={boxStyle}>
      <Icon name="search" />
      <input ref={ref} className={'input' + (className ? ' ' + className : '')} aria-label={label} {...rest} />
    </div>
  );
});
