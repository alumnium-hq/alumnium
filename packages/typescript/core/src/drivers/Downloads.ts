export namespace Downloads {
  export interface Props {
    dir?: string | undefined;
    successful?: readonly string[];
    errored?: readonly string[];
    inProgress?: readonly string[];
  }
}

export class Downloads {
  dir: string | undefined;

  readonly successful: string[];
  readonly errored: string[];
  readonly inProgress: string[];

  constructor(props: Downloads.Props = {}) {
    this.dir = props.dir;
    this.successful = [...(props.successful ?? [])];
    this.errored = [...(props.errored ?? [])];
    this.inProgress = [...(props.inProgress ?? [])];
  }

  copy(): Downloads {
    return new Downloads(this);
  }

  since(previous: Downloads): Downloads {
    const without = (list: readonly string[], seen: readonly string[]) =>
      list.filter((item) => !seen.includes(item));

    return new Downloads({
      dir: this.dir,
      successful: without(this.successful, previous.successful),
      errored: without(this.errored, previous.errored),
      inProgress: without(this.inProgress, previous.inProgress),
    });
  }

  toString(): string {
    return [
      ...this.successful.map((file) => `File ${file} was downloaded.`),
      ...this.errored.map((error) => `Download failed: ${error}.`),
      ...this.inProgress.map((file) => `File ${file} is still downloading.`),
    ].join(" ");
  }
}
