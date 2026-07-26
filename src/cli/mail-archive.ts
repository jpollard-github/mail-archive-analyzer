import { spawnSync } from 'node:child_process';
import {
  MAIL_ARCHIVE_COMMANDS,
  renderCommandDetail,
  renderMailArchiveHelp,
} from './command-catalog.js';

const arguments_ = process.argv.slice(2);
if (arguments_.length === 0 || arguments_[0] === 'help') {
  const requested = arguments_.slice(1).join(' ');
  if (!requested) {
    console.log(renderMailArchiveHelp());
  } else {
    const command = MAIL_ARCHIVE_COMMANDS.find((entry) => entry.command === requested);
    if (!command) throw new Error(`Unknown command: ${requested}`);
    console.log(renderCommandDetail(command));
  }
} else {
  const command = [...MAIL_ARCHIVE_COMMANDS]
    .sort(
      (left, right) =>
        right.command.split(' ').length - left.command.split(' ').length,
    )
    .find((entry) => {
      const words = entry.command.split(' ');
      return arguments_.slice(0, words.length).join(' ') === entry.command;
    });
  if (!command) {
    throw new Error(
      `Unknown command: ${arguments_.join(' ')}. Run "npm run mail -- help".`,
    );
  }
  const userArguments = arguments_.slice(command.command.split(' ').length);
  for (const step of command.steps) {
    const runtime = step.runtime === 'node' ? process.execPath : 'python3';
    const runtimeArguments = [
      ...(step.runtime === 'node' ? ['--import', 'tsx'] : []),
      step.target,
      ...(step.fixedArguments ?? []),
      ...(step.acceptsUserArguments === false ? [] : userArguments),
    ];
    const result = spawnSync(runtime, runtimeArguments, {
      cwd: process.cwd(),
      stdio: 'inherit',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      break;
    }
  }
}
