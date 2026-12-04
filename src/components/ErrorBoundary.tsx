import { Component, type ReactNode } from 'react';

/** ป้องกันไม่ให้ข้อผิดพลาดของส่วนแสดงผล (เช่น แผนที่) ทำให้ทั้งแอปหยุดทำงาน */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div className="alert error" role="alert">
          {this.props.label ?? 'ส่วนนี้แสดงผลไม่ได้'} — ข้อมูลที่บันทึกแล้วไม่ได้รับผลกระทบ
          <div><button className="btn small secondary" onClick={() => this.setState({ error: null })}>ลองอีกครั้ง</button></div>
        </div>
      );
    }
    return this.props.children;
  }
}
